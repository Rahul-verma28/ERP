import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import { REMINDERS, RULE_TEMPLATES, reminderRule, toRuleWords, unknownWords, conditionsHold, fill, scheduleDue, templateVars, type RuleDraft } from '../contracts/automation';
import { assertPublicUrl, nextIstHour, privateAddress, signBody, smsHoldUntil } from '../modules/automation/safety';
import { RuleInput, ruleProblems } from '../modules/automation/rules';
import { expandGrants, ROLES } from '../contracts/roles';

class Rollback extends Error {}
async function rolledBack(fn: () => Promise<void>) {
  try {
    await withPlatform(async () => { await fn(); throw new Rollback(); }, { kind: 'platform' }, { timeoutMs: 120_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}
afterAll(() => prisma.$disconnect());

const at = (istIso: string) => new Date(`${istIso}+05:30`);

describe('automation rules', () => {
  it('checks conditions: all or any, numbers, dates, lists and empty', () => {
    const v = { balance: 1200, status: 'issued', due_date: '2026-12-04', customer: 'Meera Kulkarni', company: null };
    expect(conditionsHold({ match: 'all', items: [] }, v)).toBe(true);
    expect(conditionsHold({ match: 'all', items: [{ field: 'balance', op: 'gt', value: 0 }, { field: 'status', op: 'in', value: ['issued', 'partially_paid'] }] }, v)).toBe(true);
    expect(conditionsHold({ match: 'all', items: [{ field: 'balance', op: 'gt', value: 5000 }, { field: 'status', op: 'eq', value: 'issued' }] }, v)).toBe(false);
    expect(conditionsHold({ match: 'any', items: [{ field: 'balance', op: 'gt', value: 5000 }, { field: 'status', op: 'eq', value: 'ISSUED' }] }, v)).toBe(true);
    expect(conditionsHold({ match: 'all', items: [{ field: 'due_date', op: 'lt', value: '2026-12-10' }, { field: 'customer', op: 'contains', value: 'meera' }, { field: 'company', op: 'empty' }] }, v)).toBe(true);
  });

  it('fills {variables} and leaves unknown ones as typed', () => {
    expect(fill('Hi {customer}, ₹{balance} due {due_date}. {nope}', { customer: 'Meera', balance: '1,200.00', due_date: '4 Dec 2026' })).toBe('Hi Meera, ₹1,200.00 due 4 Dec 2026. {nope}');
    expect(templateVars({ type: 'event', event: 'invoice.issued' })).toContain('balance');
    expect(templateVars({ type: 'schedule', every: 'day', hour: 9 })).toEqual(['business', 'today']);
  });

  it('runs schedules on the right day; the 31st means the last day in short months', () => {
    const at9 = { weekday: 1, day: 30, hour: 9, lastDay: 30 };
    expect(scheduleDue({ type: 'schedule', every: 'day', hour: 9 }, at9)).toBe(true);
    expect(scheduleDue({ type: 'schedule', every: 'week', weekday: 1, hour: 9 }, at9)).toBe(true);
    expect(scheduleDue({ type: 'schedule', every: 'week', weekday: 2, hour: 9 }, at9)).toBe(false);
    expect(scheduleDue({ type: 'schedule', every: 'month', day: 31, hour: 9 }, at9)).toBe(true);
    expect(scheduleDue({ type: 'schedule', every: 'day', hour: 10 }, at9)).toBe(false);
  });

  it('every template is a valid rule', () => {
    for (const t of RULE_TEMPLATES) expect(RuleInput.safeParse(t.draft(() => randomUUID())).success, t.key).toBe(true);
  });

  it('every auto reminder builds a valid rule from its defaults', () => {
    for (const d of REMINDERS) {
      const s = { ...d.defaults, ...(d.fields.includes('role') ? { roleId: randomUUID() } : {}) };
      const r = RuleInput.safeParse(reminderRule(d, s));
      expect(r.success, d.key).toBe(true);
      for (const t of [s.subject, s.message, s.smsText]) if (t) expect(unknownWords(t, d.words), d.key).toEqual([]);
    }
  });

  it('turns friendly words into rule words and counts days the right way', () => {
    const due = REMINDERS.find((d) => d.key === 'invoice_due_reminder')!;
    expect(toRuleWords('Hi {Customer name}, ₹{amount due} by {Due date}. {Foo}', due.words)).toBe('Hi {customer}, ₹{balance} by {due_date}. {Foo}');
    expect(reminderRule(due, { ...due.defaults, days: 5 }).trigger).toMatchObject({ type: 'date', offsetDays: -5 });
    const late = REMINDERS.find((d) => d.key === 'invoice_late_reminder')!;
    expect(reminderRule(late, { ...late.defaults, days: 2 }).trigger).toMatchObject({ offsetDays: 2 });
    expect(reminderRule(due, { ...due.defaults, channel: 'both', dltTemplateId: '110716123456789012' }).steps.map((x) => x.type)).toEqual(['email', 'sms']);
  });

  it('lets module managers build only their own rules', () => {
    const g = (k: string) => expandGrants(ROLES.find((r) => r.key === k)!);
    expect(g('sales_manager').get('automation.rule.create')).toBe('own');
    expect(g('admin').get('automation.rule.edit')).toBe('all');
    expect(g('sales_person').has('automation.rule.create')).toBe(false);
  });
});

describe('automation safety', () => {
  it('blocks private, loopback and cloud-metadata addresses', async () => {
    for (const ip of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '172.20.1.1', '192.168.1.10', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '104.16.1.1', '2606:4700::1111']) expect(privateAddress(ip), ip).toBe(false);
    await expect(assertPublicUrl('http://example.com/hook')).rejects.toThrow(/https/);
    await expect(assertPublicUrl('https://localhost/hook')).rejects.toThrow(/private/);
    await expect(assertPublicUrl('https://169.254.169.254/latest/meta-data')).rejects.toThrow(/private/);
    await expect(assertPublicUrl('https://user:pw@example.com')).rejects.toThrow(/login/);
  });

  it('signs web calls the Stripe way', () => {
    expect(signBody('secret', '{"a":1}', 1_700_000_000)).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
  });

  it('holds SMS in quiet hours, and promotional SMS outside 10 AM–9 PM', () => {
    const quiet = { enabled: true, from: 21, to: 9 };
    expect(smsHoldUntil('transactional', quiet, at('2026-12-01T11:00:00'))).toBeNull();
    expect(smsHoldUntil('transactional', quiet, at('2026-12-01T22:30:00'))!.toISOString()).toBe(at('2026-12-02T09:00:00').toISOString());
    expect(smsHoldUntil('transactional', { ...quiet, enabled: false }, at('2026-12-01T22:30:00'))).toBeNull();
    expect(smsHoldUntil('promotional', { ...quiet, enabled: false }, at('2026-12-01T07:00:00'))!.toISOString()).toBe(at('2026-12-01T10:00:00').toISOString());
    expect(nextIstHour(9, at('2026-12-01T08:59:00')).toISOString()).toBe(at('2026-12-01T09:00:00').toISOString());
  });
});

describe('automation rule checks', () => {
  async function prepare() {
    const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
    const owner = await db().user.create({ data: { name: 'Owner', email: `au-${n}@example.test`, mobile: `+917${n}` } });
    const tenant = await db().tenant.create({ data: { name: `AU ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09' } });
    const roleId = (await prisma.role.findFirstOrThrow({ where: { key: 'owner', tenantId: null }, select: { id: true } })).id;
    const m = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, roleId, status: 'active' } });
    const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: owner.id, memberId: m.id, roleId, sessionId: randomUUID(), branchIds: [], scope: 'all' };
    return { ctx };
  }

  it('explains what is wrong in plain words', async () => {
    await rolledBack(async () => {
      const { ctx } = await prepare();
      const bad: RuleDraft = {
        name: 'Bad',
        trigger: { type: 'schedule', every: 'week', hour: 9 },
        conditions: { match: 'all', items: [{ field: 'balance', op: 'gt', value: 0 }] },
        steps: [
          { type: 'notify', to: { kind: 'record_owner' }, title: 'x' },
          { type: 'notify', to: { kind: 'role', roleId: randomUUID() }, title: 'x' },
          { type: 'wait', hours: 2 },
        ],
      };
      const p = await ruleProblems(ctx, bad);
      expect(p['trigger.weekday']).toMatch(/day of the week/);
      expect(p['conditions.0']).toMatch(/record/);
      expect(p['steps.0']).toMatch(/no owner/);
      expect(p['steps.1']).toMatch(/not in this business/);
      expect(p['steps.2']).toMatch(/step after it/);

      const ok = RULE_TEMPLATES.find((t) => t.key === 'invoice_due_reminder')!.draft(() => '');
      expect(await ruleProblems(ctx, ok)).toEqual({});
      const tasks: RuleDraft = { name: 'x', trigger: { type: 'event', event: 'task.created' }, conditions: { match: 'all', items: [] }, steps: [{ type: 'update_field', field: 'title', value: 'x' }, { type: 'email', to: { kind: 'customer' }, subject: 's', body: 'b' }] };
      const tp = await ruleProblems(ctx, tasks);
      expect(tp['steps.0']).toMatch(/can’t change that field/);
      expect(tp['steps.1']).toMatch(/no customer/);
    });
  });
});
