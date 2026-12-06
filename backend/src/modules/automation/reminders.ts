import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../../kernel/db';
import { AppError, notFound } from '../../kernel/errors';
import type { TenantCtx } from '../../kernel/context';
import { REMINDERS, reminderRule, reminderSummary, unknownWords, type ReminderDef, type ReminderSettings } from '../../contracts/automation';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import { providers } from '../notifications/delivery';
import { sendMessage } from '../notifications/service';
import { audit } from '../audit/service';
import { previewRule } from './engine';
import { automationLimits, createRule, setStatus, updateRule } from './rules';

// Auto reminders: the simple face of automation. Each ready-made reminder is one rule per business
// (template_key = the reminder's key), switched on or off, with its few settings kept in the rule's
// state so the screen shows exactly what was chosen.

export const ReminderSettingsS = z.object({
  days: z.number().int().min(0, 'Use 0 or more').max(30, 'Up to 30 days').optional(),
  hour: z.number().int().min(0).max(23).optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  channel: z.enum(['email', 'sms', 'both']).optional(),
  subject: z.string().trim().max(150, 'Keep the subject under 150 letters').optional(),
  message: z.string().trim().max(3000, 'Keep the message under 3,000 letters').optional(),
  smsText: z.string().trim().max(320, 'An SMS can be up to 320 letters').optional(),
  dltTemplateId: z.string().trim().max(25).optional(),
  to: z.union([z.literal('me'), z.string().uuid()]).optional(),
  roleId: z.string().uuid().optional(),
});

const defOf = (key: string) => {
  const d = REMINDERS.find((r) => r.key === key);
  if (!d) throw notFound('Reminder');
  return d;
};

const savedSettings = (state: unknown) => ((state ?? {}) as { reminder?: ReminderSettings }).reminder;

async function rolesOf(ctx: TenantCtx) {
  return db().role.findMany({ where: { OR: [{ tenantId: null }, { tenantId: ctx.tenantId }] }, select: { id: true, key: true, name: true, tenantId: true }, orderBy: { name: 'asc' } });
}

/** The reminder's settings with its defaults; role boxes start on the business's own role of that kind */
function withDefaults(def: ReminderDef, saved: ReminderSettings | undefined, roles: { id: string; key: string | null; tenantId: string | null }[], tenantId: string): ReminderSettings {
  const role = def.defaultRole ? (roles.find((r) => r.key === def.defaultRole && r.tenantId === tenantId) ?? roles.find((r) => r.key === def.defaultRole)) : undefined;
  const base: ReminderSettings = { ...def.defaults, ...(def.fields.includes('role') && role ? { roleId: role.id } : {}) };
  return { ...base, ...(saved ?? {}) };
}

/** Problems in the settings themselves, keyed by field, before the rule checks */
function settingsProblems(def: ReminderDef, s: ReminderSettings): Record<string, string> {
  const out: Record<string, string> = {};
  if (def.fields.includes('message')) {
    const email = s.channel !== 'sms';
    const sms = s.channel === 'sms' || s.channel === 'both';
    if (email && !s.subject?.trim()) out.subject = 'Write the subject';
    if (email && !s.message?.trim()) out.message = 'Write the message';
    if (sms && !s.smsText?.trim()) out.smsText = 'Write the SMS text';
    if (sms && !/^\d{12,25}$/.test(s.dltTemplateId ?? '')) out.dltTemplateId = 'Enter the DLT template ID (12–25 digits) from your DLT portal';
    if (sms && !providers.sms) out.channel = 'SMS is not set up yet. Choose Email for now.';
    for (const [k, text] of [['subject', s.subject], ['message', s.message], ['smsText', s.smsText]] as const) {
      const bad = text ? unknownWords(text, def.words) : [];
      if (bad.length && !out[k]) out[k] = `{${bad[0]}} is not a word this reminder can fill. Pick one from the list.`;
    }
  }
  if (def.fields.includes('role') && !s.roleId) out.roleId = 'Pick the team';
  return out;
}

export async function listReminders(ctx: TenantCtx) {
  const [rules, ent, perms, roles, settings, limits] = await Promise.all([
    db().automationRule.findMany({ where: { tenantId: ctx.tenantId, templateKey: { in: REMINDERS.map((r) => r.key) } } }),
    getEntitlements(ctx.tenantId),
    getRolePermissions(ctx.roleId),
    rolesOf(ctx),
    db().automationSettings.findUnique({ where: { tenantId: ctx.tenantId } }),
    automationLimits(ctx.tenantId),
  ]);
  const ist = new Date(Date.now() + 330 * 60_000);
  const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000);
  const [sent, owners, last] = await Promise.all([
    db().automationRun.count({ where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart }, status: { notIn: ['skipped', 'cancelled'] } } }),
    db().user.findMany({ where: { id: { in: [...new Set([ctx.userId, ...rules.map((r) => r.ownerUserId)])] } }, select: { id: true, name: true } }),
    db().automationRun.groupBy({ by: ['ruleId'], where: { ruleId: { in: rules.map((r) => r.id) }, status: 'done' }, _max: { finishedAt: true } }),
  ]);
  const roleName = (id?: string) => roles.find((r) => r.id === id)?.name;
  const nameOf = (id: string) => owners.find((o) => o.id === id)?.name ?? 'you';

  const data = REMINDERS.map((def) => {
    const rule = rules.find((r) => r.templateKey === def.key);
    const s = withDefaults(def, savedSettings(rule?.state), roles, ctx.tenantId);
    const owner = rule?.ownerUserId ?? ctx.userId;
    const toName = !s.to || s.to === 'me' ? (owner === ctx.userId ? 'you' : nameOf(owner)) : roleName(s.to);
    const moduleOn = ent.modules[def.module as keyof typeof ent.modules]?.status === 'active';
    const allowed = perms.has(def.permission);
    return {
      key: def.key, group: def.group, icon: def.icon, title: def.title, description: def.description,
      fields: def.fields, daysWord: def.daysWord ?? null, daysLabel: def.daysLabel ?? null, words: def.words.map((w) => w.label),
      settings: s,
      on: rule?.status === 'active',
      ruleId: rule?.id ?? null,
      summary: reminderSummary(def, s, { to: toName, role: roleName(s.roleId) }),
      lastSentAt: last.find((l) => l.ruleId === rule?.id)?._max.finishedAt ?? null,
      /** Why it can't be switched on here, in one line */
      blocked: !moduleOn ? `Needs the ${def.module === 'crm' ? 'CRM' : def.module[0].toUpperCase() + def.module.slice(1)} module` : !allowed ? 'Your role can’t see this' : null,
      ownerName: rule ? nameOf(rule.ownerUserId) : null,
    };
  });
  return {
    data,
    paused: !!settings?.paused,
    sms: providers.sms,
    me: nameOf(ctx.userId),
    roles: roles.filter((r) => r.key !== 'owner').map((r) => ({ id: r.id, name: r.name })),
    usage: { sent, max: limits.runsPerMonth },
  };
}

/** Save one reminder's settings and switch it on or off */
export async function saveReminder(ctx: TenantCtx, key: string, on: boolean, input: ReminderSettings) {
  const def = defOf(key);
  const roles = await rolesOf(ctx);
  const rule = await db().automationRule.findFirst({ where: { tenantId: ctx.tenantId, templateKey: key } });
  const s = withDefaults(def, { ...savedSettings(rule?.state), ...input }, roles, ctx.tenantId);
  const problems = settingsProblems(def, s);
  if (Object.keys(problems).length) throw new AppError('VALIDATION_FAILED', Object.values(problems)[0], { fields: problems });

  const draft = reminderRule(def, s);
  let saved;
  try {
    if (!rule) {
      saved = await createRule(ctx, draft as never, key);
      if (!on) saved = await setStatus(ctx, saved.id, false);
    } else {
      saved = await updateRule(ctx, rule.id, draft as never, rule.version);
      if ((rule.status === 'active') !== on) saved = await setStatus(ctx, rule.id, on);
    }
  } catch (e) {
    // The rule checks speak of "steps"; say it in the reminder's words
    if (e instanceof AppError && e.code === 'LIMIT_REACHED') throw new AppError('LIMIT_REACHED', e.message.replace(/active rules?/, 'reminders on').replace('Make one inactive', 'Switch one off'));
    throw e;
  }
  const state = { ...((saved.state ?? {}) as object), reminder: s } as unknown as Prisma.InputJsonValue;
  await db().automationRule.update({ where: { id: saved.id }, data: { state } });
  await audit({ action: 'automation.reminder.save', entity: 'automation_rule', entityId: saved.id, after: { key, on } });
  return { on: saved.status === 'active' };
}

/** What it would send, filled in for a recent real record; nothing is sent */
export async function previewReminder(ctx: TenantCtx, key: string, input: ReminderSettings) {
  const def = defOf(key);
  const roles = await rolesOf(ctx);
  const s = withDefaults(def, input, roles, ctx.tenantId);
  const p = await previewRule(ctx, reminderRule(def, s));
  return {
    record: p.record?.label ?? null,
    messages: p.steps.filter((x) => x.type === 'email' || x.type === 'sms' || x.type === 'notify' || x.type === 'report').map((x) => ({ kind: x.type, to: x.to, text: x.text })),
  };
}

/** Email the preview to the person testing it */
export async function testReminder(ctx: TenantCtx, key: string, input: ReminderSettings) {
  const me = await db().user.findUnique({ where: { id: ctx.userId }, select: { email: true } });
  if (!me?.email) throw new AppError('VALIDATION_FAILED', 'Add an email to your account (My account) to get test messages.');
  const p = await previewReminder(ctx, key, input);
  if (!p.messages.length) throw new AppError('VALIDATION_FAILED', 'Nothing to send yet. Add a record first, then test again.');
  const def = defOf(key);
  const body = p.messages.map((m) => `${m.kind === 'sms' ? 'SMS' : m.kind === 'email' ? 'Email' : 'Message'} to ${m.to ?? 'you'}:\n\n${m.text}`).join('\n\n— — —\n\n');
  await sendMessage({ channel: 'email', to: me.email, template: 'automation.test', subject: `[Test] ${def.title}`, text: `This is a test of an auto reminder. Only you got it.\n\n${body}` });
  return { sentTo: me.email };
}

// ── What was sent ──

export const SentQuery = z.object({
  key: z.string().max(40).optional(),
  result: z.enum(['sent', 'not_sent']).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
});

type RecordInfo = { label: string; contactId: string | null };

async function recordInfo(type: string, ids: string[]): Promise<Map<string, RecordInfo>> {
  const m = new Map<string, RecordInfo>();
  if (!ids.length) return m;
  if (type === 'invoice') for (const d of await db().salesDocument.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, contactId: true } })) m.set(d.id, { label: d.number ?? 'Invoice', contactId: d.contactId });
  if (type === 'appointment') for (const a of await db().appointment.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, contactId: true } })) m.set(a.id, { label: a.title.split(' · ')[0], contactId: a.contactId });
  if (type === 'lead') for (const c of await db().contact.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) m.set(c.id, { label: c.name, contactId: c.id });
  if (type === 'ticket') for (const t of await db().supportTicket.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, contactId: true } })) m.set(t.id, { label: t.number, contactId: t.contactId });
  return m;
}

/** Records whose number or customer matches the search */
async function matchingRecords(q: string): Promise<string[]> {
  const like = { contains: q, mode: 'insensitive' as const };
  const contacts = (await db().contact.findMany({ where: { OR: [{ name: like }, { companyName: like }] }, select: { id: true }, take: 200 })).map((c) => c.id);
  const [docs, appts, tickets] = await Promise.all([
    db().salesDocument.findMany({ where: { OR: [{ number: like }, { contactId: { in: contacts } }] }, select: { id: true }, take: 500 }),
    db().appointment.findMany({ where: { OR: [{ title: like }, { contactId: { in: contacts } }] }, select: { id: true }, take: 500 }),
    db().supportTicket.findMany({ where: { OR: [{ number: like }, { subject: like }, { contactId: { in: contacts } }] }, select: { id: true }, take: 500 }),
  ]);
  return [...contacts, ...docs.map((d) => d.id), ...appts.map((a) => a.id), ...tickets.map((t) => t.id)];
}

export async function listSent(ctx: TenantCtx, q: z.infer<typeof SentQuery>) {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const rules = await db().automationRule.findMany({
    where: { tenantId: ctx.tenantId, ...(ctx.scope === 'all' ? {} : { ownerUserId: ctx.userId }), templateKey: q.key ?? { in: REMINDERS.map((d) => d.key) } },
    select: { id: true, name: true, templateKey: true },
  });
  // A list with nothing on it (no stock low today) is not a failure: it shows as "Nothing due"
  const skippedSteps = await db().automationRunStep.findMany({ where: { tenantId: ctx.tenantId, status: 'skipped', at: { gt: since } }, select: { runId: true, type: true, output: true } });
  const quietRuns = [...new Set(skippedSteps.filter(isQuiet).map((s) => s.runId))];
  const notSentRuns = [...new Set(skippedSteps.filter((s) => !isQuiet(s)).map((s) => s.runId))];
  const where: Prisma.AutomationRunWhereInput = {
    tenantId: ctx.tenantId,
    ruleId: { in: rules.map((r) => r.id) },
    createdAt: { gt: since },
    ...(q.result === 'not_sent' ? { OR: [{ status: 'failed' }, { status: 'done', id: { in: notSentRuns } }] }
      : q.result === 'sent' ? { status: 'done', id: { notIn: [...notSentRuns, ...quietRuns] } }
      : { status: { in: ['done', 'failed'] } }),
    ...(q.q ? { recordId: { in: await matchingRecords(q.q) } } : {}),
  };
  const [rows, total] = await Promise.all([
    db().automationRun.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    db().automationRun.count({ where }),
  ]);
  const steps = await db().automationRunStep.findMany({ where: { runId: { in: rows.map((r) => r.id) } }, orderBy: [{ stepNo: 'asc' }, { at: 'desc' }] });
  const byType = new Map<string, string[]>();
  for (const r of rows) if (r.recordType && r.recordId) byType.set(r.recordType, [...(byType.get(r.recordType) ?? []), r.recordId]);
  const info = new Map<string, RecordInfo>();
  for (const [type, ids] of byType) for (const [id, v] of await recordInfo(type, ids)) info.set(id, v);

  return {
    data: rows.map((r) => {
      const rule = rules.find((x) => x.id === r.ruleId);
      const own = steps.filter((s) => s.runId === r.id);
      const skipped = own.find((s) => s.status === 'skipped' && !isQuiet(s));
      const quiet = !skipped && r.status !== 'failed' && own.some((s) => s.status === 'skipped' && isQuiet(s));
      const sentStep = own.find((s) => s.status === 'done' && s.output && typeof s.output === 'object' && 'to' in (s.output as object));
      const toOut = (sentStep?.output as { to?: string | string[] } | undefined)?.to;
      const rec = r.recordId ? info.get(r.recordId) : undefined;
      const reason = r.status === 'failed' ? plain(r.error) : skipped ? plain((skipped.output as { note?: string } | null)?.note ?? skipped.error, 'Nothing to send, or nobody to send it to.') : null;
      return {
        id: r.id,
        at: r.createdAt,
        what: REMINDERS.find((d) => d.key === rule?.templateKey)?.title ?? rule?.name ?? 'Reminder',
        record: rec?.label ?? null,
        to: Array.isArray(toOut) ? (toOut.length ? toOut.join(', ') : null) : (toOut ?? null),
        sent: !reason && !quiet,
        /** Ran, but there was nothing to send today */
        quiet,
        reason: quiet ? 'Nothing due today, so nothing was sent.' : reason,
        fix: reason && /no email|no mobile/i.test(reason) && rec?.contactId ? { label: /email/i.test(reason) ? 'Add email' : 'Add mobile', href: `/app/m/crm/${rec.contactId}` } : null,
      };
    }),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** A list step that found nothing to list */
const isQuiet = (s: { type: string; output: unknown }) => s.type === 'report' && (s.output as { rows?: number } | null)?.rows === 0;

/** Engine words → what an owner understands */
function plain(why: string | null | undefined, none = 'Could not send. It was tried again 3 times.'): string {
  if (!why) return none;
  if (/no email/i.test(why)) return 'No email on this customer.';
  if (/no mobile/i.test(why)) return 'No mobile number on this customer.';
  if (/already got/i.test(why)) return 'This customer already got today’s messages limit.';
  if (/SMS is not set up/i.test(why)) return 'SMS is not set up yet.';
  if (/Nobody/i.test(why)) return 'Nobody to send it to. Check who gets it.';
  return why.replace(/\brule\b/g, 'reminder');
}
