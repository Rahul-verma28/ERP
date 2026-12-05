import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AutomationRule, Prisma } from '@prisma/client';
import { db } from '../../kernel/db';
import { AppError, notFound } from '../../kernel/errors';
import type { TenantCtx } from '../../kernel/context';
import {
  AUTOMATION_LIMITS, ENTITIES, EVENT_TRIGGERS, MAX_CONDITIONS, MAX_STEPS, REPORTS, RULE_TEMPLATES, triggerEntity,
  type RuleDraft, type Trigger,
} from '../../contracts/automation';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import { audit } from '../audit/service';

// Automation rules: checked in full before they are saved (fields that exist, people and roles in
// this business, nothing the owner could not do by hand), with the plan's limits.

const Text = (max: number, msg = 'Write something') => z.string().trim().min(1, msg).max(max);
const Id = z.string().uuid();
const RecipientS = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('record_owner') }),
  z.object({ kind: z.literal('rule_owner') }),
  z.object({ kind: z.literal('role'), roleId: Id }),
  z.object({ kind: z.literal('user'), userId: Id }),
]);

const TriggerS = z.discriminatedUnion('type', [
  z.object({ type: z.literal('event'), event: z.enum(EVENT_TRIGGERS.map((e) => e.event) as [string, ...string[]]) }),
  z.object({ type: z.literal('date'), entity: z.enum(Object.keys(ENTITIES) as [string, ...string[]]), field: z.string(), offsetDays: z.number().int().min(-60).max(60), hour: z.number().int().min(0).max(23) }),
  z.object({ type: z.literal('schedule'), every: z.enum(['day', 'week', 'month']), weekday: z.number().int().min(0).max(6).optional(), day: z.number().int().min(1).max(31).optional(), hour: z.number().int().min(0).max(23) }),
  z.object({ type: z.literal('webhook') }),
]);

const StepS = z.discriminatedUnion('type', [
  z.object({ type: z.literal('notify'), to: RecipientS, title: Text(150, 'Write the title'), body: z.string().trim().max(1000).optional() }),
  z.object({
    type: z.literal('email'),
    to: z.union([RecipientS, z.object({ kind: z.literal('customer') }), z.object({ kind: z.literal('address'), address: z.string().trim().email('Enter an email address') })]),
    subject: Text(150, 'Write the subject'),
    body: Text(3000, 'Write the message'),
  }),
  z.object({
    type: z.literal('sms'),
    to: z.object({ kind: z.literal('customer') }),
    dltTemplateId: z.string().trim().regex(/^\d{12,25}$/, 'Enter the DLT template ID (12–25 digits)'),
    purpose: z.enum(['transactional', 'promotional']),
    body: Text(320, 'Write the SMS text'),
  }),
  z.object({ type: z.literal('create_task'), title: Text(200, 'Write the task title'), assignTo: RecipientS, dueInDays: z.number().int().min(0).max(365), priority: z.enum(['low', 'medium', 'high', 'urgent']) }),
  z.object({ type: z.literal('assign'), roleId: Id }),
  z.object({ type: z.literal('update_field'), field: z.string().max(40), value: z.string().max(40) }),
  z.object({ type: z.literal('wait'), hours: z.number().int().min(1, 'At least 1 hour').max(720, 'At most 30 days') }),
  z.object({ type: z.literal('webhook'), url: z.string().trim().url('Enter a web address').max(500).refine((u) => u.startsWith('https://'), 'Use an https:// address') }),
  z.object({ type: z.literal('report'), report: z.enum(REPORTS.map((r) => r.key) as [string, ...string[]]), to: RecipientS }),
]);

export const RuleInput = z.object({
  name: Text(80, 'Name the rule'),
  description: z.string().trim().max(300).optional().nullable(),
  trigger: TriggerS,
  conditions: z.object({
    match: z.enum(['all', 'any']),
    items: z.array(z.object({ field: z.string().max(40), op: z.enum(['eq', 'neq', 'gt', 'lt', 'contains', 'empty', 'not_empty', 'in']), value: z.union([z.string().max(200), z.number(), z.array(z.string().max(60)).max(20)]).optional() })).max(MAX_CONDITIONS),
  }),
  steps: z.array(StepS).min(1, 'Add at least one step').max(MAX_STEPS, `Up to ${MAX_STEPS} steps`),
});
export type RuleInput = z.infer<typeof RuleInput>;

/** Plain-language problems, keyed by field path; empty when the rule can be saved */
export async function ruleProblems(ctx: TenantCtx, r: RuleDraft): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const perms = await getRolePermissions(ctx.roleId);
  const entity = triggerEntity(r.trigger as Trigger);
  if (r.trigger.type === 'date') {
    const def = ENTITIES[r.trigger.entity];
    if (!def.dates.some((d) => d.key === (r.trigger as { field: string }).field)) out['trigger.field'] = `Pick a date of the ${def.label.toLowerCase()}`;
  }
  if (r.trigger.type === 'schedule' && r.trigger.every === 'week' && r.trigger.weekday === undefined) out['trigger.weekday'] = 'Pick the day of the week';
  if (r.trigger.type === 'schedule' && r.trigger.every === 'month' && r.trigger.day === undefined) out['trigger.day'] = 'Pick the day of the month';
  if (entity && !perms.has(ENTITIES[entity].permission)) out.trigger = `You can’t open ${ENTITIES[entity].label.toLowerCase()}s, so you can’t build rules on them`;

  const fields = entity ? ENTITIES[entity].fields : [];
  r.conditions.items.forEach((c, i) => {
    if (!entity) out[`conditions.${i}`] = 'Conditions need a trigger about a record';
    else if (!fields.some((f) => f.key === c.field)) out[`conditions.${i}`] = 'Pick a field';
    else if (!['empty', 'not_empty'].includes(c.op) && (c.value === undefined || c.value === '' || (Array.isArray(c.value) && !c.value.length))) out[`conditions.${i}`] = 'Enter a value';
  });

  // Roles and people must be in this business
  const roleIds = new Set<string>();
  const userIds = new Set<string>();
  const want = (to: unknown) => {
    const t = to as { kind: string; roleId?: string; userId?: string };
    if (t.kind === 'role') roleIds.add(t.roleId!);
    if (t.kind === 'user') userIds.add(t.userId!);
  };
  r.steps.forEach((s) => {
    if ('to' in s) want(s.to);
    if (s.type === 'create_task') want(s.assignTo);
    if (s.type === 'assign') roleIds.add(s.roleId);
  });
  const roles = new Set((await db().role.findMany({ where: { id: { in: [...roleIds] }, OR: [{ tenantId: null }, { tenantId: ctx.tenantId }] }, select: { id: true } })).map((x) => x.id));
  const users = new Set((await db().tenantMember.findMany({ where: { tenantId: ctx.tenantId, userId: { in: [...userIds] }, status: 'active' }, select: { userId: true } })).map((x) => x.userId));

  r.steps.forEach((s, i) => {
    const key = `steps.${i}`;
    const check = (to: unknown) => {
      const t = to as { kind: string; roleId?: string; userId?: string };
      if (t.kind === 'role' && !roles.has(t.roleId!)) out[key] = 'That role is not in this business';
      if (t.kind === 'user' && !users.has(t.userId!)) out[key] = 'That person is not active in this business';
      if (t.kind === 'record_owner' && !entity) out[key] = 'This trigger has no record, so there is no owner';
      if (t.kind === 'customer' && !entity) out[key] = 'This trigger has no record, so there is no customer';
      if (t.kind === 'customer' && entity === 'task') out[key] = 'Tasks have no customer';
    };
    if ('to' in s) check(s.to);
    if (s.type === 'create_task') {
      check(s.assignTo);
      if (!perms.has('tasks.task.create')) out[key] = 'You can’t create tasks';
    }
    if ((s.type === 'assign' || s.type === 'update_field' || s.type === 'sms') && !entity) out[key] = 'This step needs a trigger about a record';
    if (s.type === 'assign') {
      if (!roles.has(s.roleId)) out[key] = 'That role is not in this business';
      if (entity && !['lead', 'ticket', 'task'].includes(entity)) out[key] = `A ${ENTITIES[entity].label.toLowerCase()} can’t be assigned`;
    }
    if (s.type === 'update_field' && entity) {
      const w = ENTITIES[entity].writable.find((f) => f.key === s.field);
      if (!w) out[key] = `A rule can’t change that field of a ${ENTITIES[entity].label.toLowerCase()}`;
      else if (!w.options.some((o) => o.value === s.value)) out[key] = 'Pick one of the listed values';
    }
    if (s.type === 'report') {
      const rep = REPORTS.find((x) => x.key === s.report)!;
      if (!perms.has(rep.permission)) out[key] = `You can’t see ${rep.label.toLowerCase()}`;
    }
    if (s.type === 'wait' && i === r.steps.length - 1) out[key] = 'A wait needs a step after it';
  });
  return out;
}

const assertProblems = async (ctx: TenantCtx, r: RuleDraft) => {
  const p = await ruleProblems(ctx, r);
  if (Object.keys(p).length) throw new AppError('VALIDATION_FAILED', Object.values(p)[0], { fields: p });
};

export async function automationLimits(tenantId: string) {
  const ent = await getEntitlements(tenantId);
  return AUTOMATION_LIMITS[ent.planKey] ?? AUTOMATION_LIMITS[ent.status === 'trialing' ? 'professional' : 'free'];
}

async function assertRoomForActive(ctx: TenantCtx, exceptId?: string) {
  const limits = await automationLimits(ctx.tenantId);
  const active = await db().automationRule.count({ where: { tenantId: ctx.tenantId, status: 'active', id: exceptId ? { not: exceptId } : undefined } });
  if (active >= limits.activeRules) throw new AppError('LIMIT_REACHED', `Your plan allows ${limits.activeRules} active rule${limits.activeRules === 1 ? '' : 's'}. Make one inactive, or see plans for more.`);
}

const columns = (r: RuleDraft) => ({
  name: r.name,
  description: r.description ?? null,
  trigger: r.trigger as unknown as Prisma.InputJsonValue,
  triggerType: r.trigger.type,
  triggerEvent: r.trigger.type === 'event' ? r.trigger.event : null,
  conditions: r.conditions as unknown as Prisma.InputJsonValue,
  steps: r.steps as unknown as Prisma.InputJsonValue,
});

/** "own" scope sees and changes only rules they own */
export async function scopedRule(ctx: TenantCtx, id: string) {
  const r = await db().automationRule.findUnique({ where: { id } });
  if (!r || (ctx.scope !== 'all' && r.ownerUserId !== ctx.userId)) throw notFound('Rule');
  return r;
}

const token = () => randomBytes(24).toString('base64url');

export async function createRule(ctx: TenantCtx, r: RuleInput, templateKey?: string) {
  await assertProblems(ctx, r as RuleDraft);
  await assertRoomForActive(ctx);
  const rule = await db().automationRule.create({
    data: {
      tenantId: ctx.tenantId, ownerUserId: ctx.userId, ...columns(r as RuleDraft), templateKey: templateKey ?? null,
      webhookToken: r.trigger.type === 'webhook' ? token() : null,
      webhookSecret: r.steps.some((s) => s.type === 'webhook') ? token() : null,
    },
  });
  await audit({ action: 'automation.rule.create', entity: 'automation_rule', entityId: rule.id, after: { name: rule.name, trigger: r.trigger, steps: r.steps.map((s) => s.type) } });
  return rule;
}

export async function updateRule(ctx: TenantCtx, id: string, r: RuleInput, version: number) {
  const before = await scopedRule(ctx, id);
  if (before.version !== version) throw new AppError('VERSION_CONFLICT', 'Someone changed this rule. Reload to see the latest.');
  await assertProblems(ctx, r as RuleDraft);
  const rule = await db().automationRule.update({
    where: { id },
    data: {
      ...columns(r as RuleDraft), version: { increment: 1 },
      webhookToken: r.trigger.type === 'webhook' ? (before.webhookToken ?? token()) : null,
      webhookSecret: r.steps.some((s) => s.type === 'webhook') ? (before.webhookSecret ?? token()) : before.webhookSecret,
    },
  });
  await audit({ action: 'automation.rule.update', entity: 'automation_rule', entityId: id, before: { name: before.name, trigger: before.trigger, steps: before.steps }, after: { name: rule.name, trigger: r.trigger, steps: r.steps } });
  return rule;
}

export async function setStatus(ctx: TenantCtx, id: string, active: boolean) {
  const r = await scopedRule(ctx, id);
  if (active && r.status !== 'active') {
    await assertRoomForActive(ctx, id);
    // Switching back on checks the rule again: a role or person may be gone
    await assertProblems(ctx, { name: r.name, trigger: r.trigger as never, conditions: r.conditions as never, steps: r.steps as never });
  }
  const rule = await db().automationRule.update({ where: { id }, data: { status: active ? 'active' : 'inactive', failStreak: active ? 0 : r.failStreak } });
  if (!active) await db().automationRun.updateMany({ where: { ruleId: id, status: { in: ['queued', 'waiting'] } }, data: { status: 'cancelled', finishedAt: new Date(), error: 'Rule made inactive' } });
  await audit({ action: active ? 'automation.rule.activate' : 'automation.rule.deactivate', entity: 'automation_rule', entityId: id });
  return rule;
}

/** Only a rule that never ran can be deleted; others are made inactive (their runs stay readable) */
export async function deleteRule(ctx: TenantCtx, id: string) {
  const r = await scopedRule(ctx, id);
  if (await db().automationRun.count({ where: { ruleId: id } })) throw new AppError('CONFLICT', 'This rule has run before, so it is kept for its history. Make it inactive instead.');
  await db().automationRule.delete({ where: { id } });
  await audit({ action: 'automation.rule.delete', entity: 'automation_rule', entityId: id, before: { name: r.name } });
}

/** A ready-made rule with this business's role ids; fails plainly when a role it needs is missing */
export async function draftFromTemplate(ctx: TenantCtx, key: string): Promise<RuleDraft> {
  const t = RULE_TEMPLATES.find((x) => x.key === key);
  if (!t) throw notFound('Template');
  const roles = await db().role.findMany({ where: { key: { in: t.roles }, OR: [{ tenantId: null }, { tenantId: ctx.tenantId }] }, select: { id: true, key: true, tenantId: true } });
  const byKey = (k: string) => {
    const r = roles.find((x) => x.key === k && x.tenantId === ctx.tenantId) ?? roles.find((x) => x.key === k);
    if (!r) throw new AppError('VALIDATION_FAILED', `This template needs the ${k.replace(/_/g, ' ')} role, which this business doesn’t have.`);
    return r.id;
  };
  return t.draft(byKey);
}

/** What the rule list shows; secrets stay out unless asked for */
export function ruleView(r: AutomationRule, opts: { secrets?: boolean } = {}) {
  const { webhookSecret, webhookToken, state: _s, tenantId: _t, ...rest } = r;
  return {
    ...rest,
    webhook: webhookToken ? { url: `/api/v1/hooks/automation/${opts.secrets ? webhookToken : '…'}` } : null,
    signingSecret: opts.secrets ? webhookSecret : webhookSecret ? '…' : null,
  };
}

export async function listRules(ctx: TenantCtx) {
  const rows = await db().automationRule.findMany({ where: { tenantId: ctx.tenantId, ...(ctx.scope === 'all' ? {} : { ownerUserId: ctx.userId }) }, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] });
  const ids = rows.map((r) => r.id);
  const month = new Date(Date.now() - 30 * 86_400_000);
  const [counts, owners] = await Promise.all([
    db().automationRun.groupBy({ by: ['ruleId', 'status'], where: { ruleId: { in: ids }, createdAt: { gt: month } }, _count: true }),
    db().user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ownerUserId))] } }, select: { id: true, name: true } }),
  ]);
  return {
    data: rows.map((r) => ({
      ...ruleView(r),
      owner: owners.find((o) => o.id === r.ownerUserId)?.name ?? null,
      runs30d: counts.filter((c) => c.ruleId === r.id).reduce((t, c) => t + c._count, 0),
      failed30d: counts.filter((c) => c.ruleId === r.id && c.status === 'failed').reduce((t, c) => t + c._count, 0),
    })),
  };
}
