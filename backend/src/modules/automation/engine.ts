import type { AutomationRule, AutomationRun, Prisma } from '@prisma/client';
import { db, prisma, withPlatform, withTenant } from '../../kernel/db';
import { automationScope } from '../../kernel/automationScope';
import { JobTally, reason } from '../../kernel/jobs';
import type { TenantCtx } from '../../kernel/context';
import {
  ENTITIES, EVENT_TRIGGERS, FAIL_STREAK_LIMIT, MAX_DEPTH, RETRY_MINUTES, REPORTS, conditionsHold, fill, scheduleDue, triggerEntity,
  type AutomationEntity, type Conditions, type Recipient, type RuleDraft, type Step, type Trigger,
} from '../../contracts/automation';
import { notificationsWithDefaults } from '../../contracts/account';
import { consumer, type EventType } from '../events/outbox';
import { notify, sendMessage } from '../notifications/service';
import { providers } from '../notifications/delivery';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import { audit } from '../audit/service';
import { TaskInput, createTask } from '../tasks/service';
import { noteReminder } from '../billing/reminded';
import { eventRecordId, latestRecordId, loadRecord, recordsOnDay, type LoadedRecord } from './records';
import { automationLimits, ruleProblems } from './rules';
import { assertPublicUrl, signBody, smsHoldUntil } from './safety';

// The automation engine. Events, date checks and schedules make runs (one per rule and trigger);
// a worker loop claims due runs and does their steps one at a time, each in its own transaction,
// as the rule's owner. A failed step is tried again after 1, 5 and 30 minutes, then the run fails.

const DAY = 86_400_000;
const istNow = (d = new Date()) => new Date(d.getTime() + 330 * 60_000);
const istDay = (d = new Date()) => istNow(d).toISOString().slice(0, 10);

// ── Making runs ──

async function automationOpen(tenantId: string) {
  const ent = await getEntitlements(tenantId);
  if (ent.modules.automation.status !== 'active') return false;
  const s = await prisma.automationSettings.findUnique({ where: { tenantId } });
  return !s?.paused;
}

/** Queue one run, unless this trigger already made one or the month's runs are used up */
async function enqueue(rule: AutomationRule, triggerKey: string, opts: { recordType?: string | null; recordId?: string | null; depth?: number; payload?: Record<string, unknown> } = {}) {
  const limits = await automationLimits(rule.tenantId);
  const ist = istNow();
  const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000);
  const used = await prisma.automationRun.count({ where: { tenantId: rule.tenantId, createdAt: { gte: monthStart }, status: { notIn: ['skipped', 'cancelled'] } } });
  if (used >= limits.runsPerMonth) return false;
  const made = await prisma.automationRun.createMany({
    data: [{ tenantId: rule.tenantId, ruleId: rule.id, ruleVersion: rule.version, triggerKey, recordType: opts.recordType ?? null, recordId: opts.recordId ?? null, depth: opts.depth ?? 0, payload: (opts.payload ?? {}) as Prisma.InputJsonValue }],
    skipDuplicates: true,
  });
  return made.count > 0;
}

/** An event a rule listens to: one run per active rule (a rule never starts itself; chains stop at 3) */
async function dispatch(evt: { id: string; type: string; tenantId: string | null; payload: Record<string, unknown> }) {
  if (!evt.tenantId || !(await automationOpen(evt.tenantId))) return;
  const meta = evt.payload._automation as { depth: number; ruleId: string } | undefined;
  const depth = meta?.depth ?? 0;
  if (depth >= MAX_DEPTH) return;
  const entity = EVENT_TRIGGERS.find((e) => e.event === evt.type)!.entity;
  const rules = await prisma.automationRule.findMany({ where: { tenantId: evt.tenantId, status: 'active', triggerEvent: evt.type } });
  for (const rule of rules) {
    if (rule.id === meta?.ruleId) continue;
    await enqueue(rule, `event:${evt.id}`, { recordType: entity, recordId: eventRecordId(evt.payload), depth });
  }
}

for (const t of EVENT_TRIGGERS) consumer(`automation.dispatch.${t.event}`, t.event as EventType, (evt) => dispatch(evt), { platform: true });

/** Hourly: date rules whose day and hour have come, and schedules due this hour (catching up within the day) */
export async function runAutomationScan(now = new Date()) {
  const tally = new JobTally();
  const ist = istNow(now);
  const hour = ist.getUTCHours();
  const lastDay = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + 1, 0)).getUTCDate();
  const today = istDay(now);
  const rules = await prisma.automationRule.findMany({ where: { status: 'active', triggerType: { in: ['date', 'schedule'] } } });
  const open = new Map<string, boolean>();
  let made = 0;
  for (const rule of rules) {
    await tally.item(`rule ${rule.id}`, async () => {
      if (!open.has(rule.tenantId)) open.set(rule.tenantId, await automationOpen(rule.tenantId));
      if (!open.get(rule.tenantId)) return;
      const t = rule.trigger as unknown as Trigger;
      if (t.type === 'schedule') {
        // Catch up later in the same day if the hour was missed (a restart)
        if (hour < t.hour || !scheduleDue(t, { weekday: ist.getUTCDay(), day: ist.getUTCDate(), hour: t.hour, lastDay })) return;
        if (await enqueue(rule, `schedule:${today}`)) made++;
      } else if (t.type === 'date') {
        if (hour < t.hour) return;
        // offset -3 = three days before: today is the record's date minus 3
        const day = new Date(Date.parse(`${today}T00:00:00Z`) - t.offsetDays * DAY).toISOString().slice(0, 10);
        const ids = await withTenant({ kind: 'system', tenantId: rule.tenantId }, () => recordsOnDay(t.entity, t.field, day));
        for (const id of ids) if (await enqueue(rule, `date:${day}:${id}`, { recordType: t.entity, recordId: id })) made++;
      }
    });
  }
  tally.note(made > 0 && `${made} run${made === 1 ? '' : 's'} queued`);
  return tally;
}

/** An incoming web call to a rule's private address */
export async function receiveWebhook(token: string, body: unknown) {
  const rule = await prisma.automationRule.findFirst({ where: { webhookToken: token, status: 'active', triggerType: 'webhook' } });
  if (!rule || !(await automationOpen(rule.tenantId))) return { accepted: false };
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : { value: body };
  const ok = await enqueue(rule, `webhook:${crypto.randomUUID()}`, { payload });
  return { accepted: ok };
}

// ── Running ──

const LEASE_MINUTES = 5;

/** Claim and run what is due; returns how many runs were picked up */
export async function runDueAutomations(batch = 10): Promise<number> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH due AS (
      SELECT id FROM automation_runs
       WHERE ((status IN ('queued', 'waiting') AND next_at <= now()) OR (status = 'running' AND locked_until < now()))
         AND (locked_until IS NULL OR locked_until < now())
       ORDER BY next_at LIMIT ${batch} FOR UPDATE SKIP LOCKED)
    UPDATE automation_runs r SET status = 'running', locked_until = now() + make_interval(mins => ${LEASE_MINUTES}::int)
      FROM due WHERE r.id = due.id RETURNING r.id`;
  for (const { id } of rows) {
    const run = await prisma.automationRun.findUnique({ where: { id } });
    if (!run) continue;
    try {
      await executeRun(run);
    } catch (e) {
      console.error(`[automation] run ${id}:`, reason(e));
      await prisma.automationRun.update({ where: { id }, data: { status: 'queued', lockedUntil: null, nextAt: new Date(Date.now() + 60_000), error: reason(e) } }).catch(() => undefined);
    }
  }
  return rows.length;
}

const finish = (id: string, data: Prisma.AutomationRunUpdateInput) => prisma.automationRun.update({ where: { id }, data: { ...data, lockedUntil: null } });
const logStep = (run: AutomationRun, stepNo: number, type: string, status: 'done' | 'failed' | 'skipped' | 'waiting', out: { output?: unknown; error?: string; attempt?: number }) =>
  prisma.automationRunStep.create({ data: { tenantId: run.tenantId, runId: run.id, stepNo, type, status, attempt: out.attempt ?? 1, output: (out.output ?? undefined) as Prisma.InputJsonValue | undefined, error: out.error?.slice(0, 500) } });

/** The rule's owner as the person steps act for; null if they left the business */
async function ownerCtx(rule: AutomationRule): Promise<TenantCtx | null> {
  const m = await prisma.tenantMember.findFirst({ where: { tenantId: rule.tenantId, userId: rule.ownerUserId, status: 'active' } });
  if (!m) return null;
  return { kind: 'tenant', tenantId: rule.tenantId, userId: m.userId, memberId: m.id, roleId: m.roleId, sessionId: 'automation', branchIds: m.branchIds, scope: 'all' };
}

async function executeRun(run: AutomationRun) {
  const rule = await prisma.automationRule.findUnique({ where: { id: run.ruleId } });
  if (!rule || rule.status !== 'active') return finish(run.id, { status: 'cancelled', error: 'The rule is inactive', finishedAt: new Date() });
  const settings = await prisma.automationSettings.findUnique({ where: { tenantId: rule.tenantId } });
  if (settings?.paused) return finish(run.id, { status: 'queued', nextAt: new Date(Date.now() + 10 * 60_000) });
  if ((await getEntitlements(rule.tenantId)).modules.automation.status !== 'active') return finish(run.id, { status: 'cancelled', error: 'Automation is not part of the plan now', finishedAt: new Date() });
  const ctx = await ownerCtx(rule);
  if (!ctx) {
    await prisma.automationRule.update({ where: { id: rule.id }, data: { status: 'inactive' } });
    await withPlatform(() => audit({ tenantId: rule.tenantId, actorId: null, action: 'automation.rule.deactivate', entity: 'automation_rule', entityId: rule.id, after: { reason: 'Owner no longer active' } }));
    return finish(run.id, { status: 'failed', error: 'The rule’s owner is no longer active in this business, so the rule was made inactive', finishedAt: new Date() });
  }
  const perms = await getRolePermissions(ctx.roleId);
  const entity = (run.recordType as AutomationEntity | null) ?? null;
  let rec: LoadedRecord | null = null;
  if (entity && run.recordId) {
    rec = await withTenant(ctx, () => loadRecord(entity, run.recordId!));
    if (!rec) return finish(run.id, { status: 'skipped', error: 'The record was deleted', finishedAt: new Date() });
    // An owner who sees only their own records gets runs only for those
    if (perms.get(ENTITIES[entity].permission) === 'own' && rec.ownerUserId !== ctx.userId) return finish(run.id, { status: 'skipped', error: 'Not one of the rule owner’s records', finishedAt: new Date() });
  }
  if (run.stepIndex === 0 && !conditionsHold(rule.conditions as unknown as Conditions, rec?.values ?? {})) return finish(run.id, { status: 'skipped', error: 'Conditions not met', finishedAt: new Date() });

  const steps = rule.steps as unknown as Step[];
  for (let i = run.stepIndex; i < steps.length; i++) {
    const step = steps[i];
    try {
      const out = await automationScope.run({ depth: run.depth, ruleId: rule.id }, () => runStep(step, { rule, run, ctx, rec, perms }));
      if (out.wait) {
        await logStep(run, i, step.type, 'waiting', { output: { until: out.wait.toISOString(), why: out.note } });
        return finish(run.id, { status: 'waiting', nextAt: out.wait, stepIndex: out.sameStep ? i : i + 1, attempts: 0 });
      }
      await logStep(run, i, step.type, out.skipped ? 'skipped' : 'done', { output: out.note ? { ...((out.output as object | undefined) ?? {}), note: out.note } : out.output, attempt: run.attempts + 1 });
      if (out.reload && rec) rec = (await withTenant(ctx, () => loadRecord(rec!.entity, rec!.id))) ?? rec;
      await prisma.automationRun.update({ where: { id: run.id }, data: { stepIndex: i + 1, attempts: 0 } });
      run.attempts = 0;
    } catch (e) {
      const why = reason(e);
      const attempts = run.attempts + 1;
      await logStep(run, i, step.type, 'failed', { error: why, attempt: attempts });
      if (attempts <= RETRY_MINUTES.length) return finish(run.id, { status: 'queued', attempts, stepIndex: i, error: why, nextAt: new Date(Date.now() + RETRY_MINUTES[attempts - 1] * 60_000) });
      await finish(run.id, { status: 'failed', attempts, stepIndex: i, error: why, finishedAt: new Date() });
      const streak = rule.failStreak + 1;
      const off = streak >= FAIL_STREAK_LIMIT;
      await prisma.automationRule.update({ where: { id: rule.id }, data: { failStreak: streak, lastRunAt: new Date(), ...(off ? { status: 'inactive' } : {}) } });
      await withTenant(ctx, () =>
        notify(rule.ownerUserId, off ? `Automation "${rule.name}" was switched off` : `Automation "${rule.name}" failed`, off ? `It failed ${streak} times in a row. Last problem: ${why}` : `Step ${i + 1} (${step.type}): ${why}`, `/app/m/automation/runs/${run.id}`),
      );
      return;
    }
  }
  await finish(run.id, { status: 'done', finishedAt: new Date(), error: null });
  await prisma.automationRule.update({ where: { id: rule.id }, data: { failStreak: 0, lastRunAt: new Date() } });
}

// ── Steps ──

interface StepEnv {
  rule: AutomationRule;
  run: AutomationRun;
  ctx: TenantCtx;
  rec: LoadedRecord | null;
  perms: Map<string, string>;
}

interface StepOut {
  output?: Record<string, unknown>;
  note?: string;
  skipped?: boolean;
  /** Stop here and carry on at this time */
  wait?: Date;
  /** Run this same step again then (quiet hours) */
  sameStep?: boolean;
  /** The record changed: read it again for later steps */
  reload?: boolean;
}

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const prettyDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** {variables} for messages; `customer` = the customer-facing link for {link} */
export async function varsFor(env: Pick<StepEnv, 'rule' | 'run' | 'rec'>, audience: 'team' | 'customer'): Promise<Record<string, string>> {
  const t = await db().tenant.findUnique({ where: { id: env.rule.tenantId }, select: { name: true } });
  const vars: Record<string, string> = { business: t?.name ?? '', today: prettyDate(istDay()) };
  const rec = env.rec;
  if (rec) {
    const def = ENTITIES[rec.entity];
    for (const f of def.fields) {
      const v = rec.values[f.key];
      if (v === null || v === undefined) vars[f.key] = '';
      else if (f.type === 'date') vars[f.key] = prettyDate(String(v));
      else if (f.type === 'choice') vars[f.key] = f.options?.find((o) => o.value === v)?.label ?? String(v);
      else if (f.type === 'number' && /₹/.test(f.label)) vars[f.key] = money(Number(v));
      else vars[f.key] = String(v);
    }
    const owner = rec.ownerUserId ? await db().user.findUnique({ where: { id: rec.ownerUserId }, select: { name: true } }) : null;
    vars.owner = owner?.name ?? '';
    vars.link = audience === 'customer' ? (rec.publicLink ?? '') : rec.appLink;
  }
  const payload = env.run.payload as Record<string, unknown>;
  for (const [k, v] of Object.entries(payload ?? {})) if (['string', 'number', 'boolean'].includes(typeof v) && /^[a-z_][a-z0-9_]{0,30}$/i.test(k)) vars[`payload_${k.toLowerCase()}`] = String(v).slice(0, 500);
  return vars;
}

/** Turns per role: the next active member after the one who got the last */
async function nextInRole(rule: AutomationRule, roleId: string): Promise<string | null> {
  const members = await db().tenantMember.findMany({ where: { tenantId: rule.tenantId, roleId, status: 'active' }, orderBy: { createdAt: 'asc' }, select: { userId: true } });
  if (!members.length) return null;
  const state = (rule.state ?? {}) as { rr?: Record<string, string> };
  const last = state.rr?.[roleId];
  const next = members[(members.findIndex((m) => m.userId === last) + 1) % members.length].userId;
  const fresh = await db().automationRule.findUnique({ where: { id: rule.id }, select: { state: true } });
  const s = (fresh?.state ?? {}) as { rr?: Record<string, string> };
  await db().automationRule.update({ where: { id: rule.id }, data: { state: { ...s, rr: { ...(s.rr ?? {}), [roleId]: next } } } });
  rule.state = { ...s, rr: { ...(s.rr ?? {}), [roleId]: next } };
  return next;
}

/** Active people a recipient means; a role = everyone in it (up to 50) */
async function people(to: Recipient, env: StepEnv): Promise<string[]> {
  const active = async (ids: string[]) => (await db().tenantMember.findMany({ where: { tenantId: env.rule.tenantId, userId: { in: ids }, status: 'active' }, select: { userId: true } })).map((m) => m.userId);
  if (to.kind === 'rule_owner') return [env.rule.ownerUserId];
  if (to.kind === 'record_owner') return active([env.rec?.ownerUserId ?? env.rule.ownerUserId]);
  if (to.kind === 'user') return active([to.userId]);
  return (await db().tenantMember.findMany({ where: { tenantId: env.rule.tenantId, roleId: to.roleId, status: 'active' }, select: { userId: true }, take: 50 })).map((m) => m.userId);
}

const names = async (ids: string[]) => (await db().user.findMany({ where: { id: { in: ids } }, select: { name: true } })).map((u) => u.name);

/** Auto reminders that ask for payment; a thank-you is not a reminder */
const PAYMENT_REMINDERS = new Set(['invoice_due_reminder', 'invoice_late_reminder']);

/** A payment reminder shows on the Dues page as the customer's Last reminder */
export async function notePaymentReminder(rule: { tenantId: string; templateKey: string | null }, rec: LoadedRecord | null | undefined, via: 'email' | 'sms') {
  if (rec?.entity !== 'invoice' || !rec.contactId || !rule.templateKey || !PAYMENT_REMINDERS.has(rule.templateKey)) return;
  await noteReminder(rule.tenantId, rec.contactId, via);
}

/** Messages to one customer per day stay within Settings › Notifications › daily limit */
async function customerCapReached(tenantId: string, target: string) {
  const t = await db().tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { preferences: true } });
  const s = notificationsWithDefaults(((t.preferences ?? {}) as { notifications?: unknown }).notifications);
  const sent = await db().notificationLog.count({ where: { tenantId, target, sentAt: { gt: new Date(Date.now() - DAY) }, template: { startsWith: 'customer.' } } });
  return { reached: sent >= s.dailyCap, cap: s.dailyCap, quiet: s.quietHours };
}

async function runStep(step: Step, env: StepEnv): Promise<StepOut> {
  const { rule, ctx, rec } = env;
  switch (step.type) {
    case 'wait':
      return { wait: new Date(Date.now() + step.hours * 3_600_000), note: `Waiting ${step.hours} hour${step.hours === 1 ? '' : 's'}` };

    case 'webhook': {
      const vars = rec ? rec.values : {};
      const body = JSON.stringify({ rule: { id: rule.id, name: rule.name }, run: env.run.id, record: rec ? { type: rec.entity, id: rec.id, ...vars } : null, payload: env.run.payload, sentAt: new Date().toISOString() });
      const url = await assertPublicUrl(step.url);
      const res = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json', 'user-agent': 'AHEAD-Automation/1', 'x-ahead-signature': signBody(rule.webhookSecret ?? '', body) }, body });
      if (res.status >= 300) throw new Error(`The address answered ${res.status}`);
      return { output: { status: res.status, host: url.host } };
    }

    default:
      return withTenant(ctx, () => teamStep(step, env));
  }
}

/** Steps that read or write this business's data, inside its transaction */
async function teamStep(step: Step, env: StepEnv): Promise<StepOut> {
  const { rule, ctx, rec } = env;
  const team = () => varsFor(env, 'team');
  switch (step.type) {
    case 'notify': {
      const vars = await team();
      const ids = await people(step.to, env);
      for (const id of ids) await notify(id, fill(step.title, vars).slice(0, 200), step.body ? fill(step.body, vars).slice(0, 1000) : undefined, rec?.appLink.replace(/^https?:\/\/[^/]+/, '') ?? '/app/m/automation');
      return { output: { to: await names(ids) }, skipped: !ids.length, note: ids.length ? undefined : 'Nobody to notify' };
    }

    case 'email': {
      if (step.to.kind === 'customer') {
        const to = rec?.customer.email;
        if (!to) return { skipped: true, note: 'The customer has no email' };
        const cap = await customerCapReached(rule.tenantId, to);
        if (cap.reached) return { skipped: true, note: `The customer already got ${cap.cap} message${cap.cap === 1 ? '' : 's'} today` };
        const vars = await varsFor(env, 'customer');
        await sendMessage({ channel: 'email', to, template: `automation.${rule.id}`, subject: fill(step.subject, vars), text: fill(step.body, vars) });
        await db().notificationLog.create({ data: { tenantId: rule.tenantId, template: 'customer.automation', channel: 'email', target: to } });
        await notePaymentReminder(rule, rec, 'email');
        return { output: { to: rec?.customer.name ?? to } };
      }
      const vars = await team();
      const addresses =
        step.to.kind === 'address'
          ? [step.to.address]
          : (await db().user.findMany({ where: { id: { in: await people(step.to, env) } }, select: { email: true } })).map((u) => u.email).filter((e): e is string => !!e);
      for (const to of addresses) await sendMessage({ channel: 'email', to, template: `automation.${rule.id}`, subject: fill(step.subject, vars), text: fill(step.body, vars) });
      return { output: { sent: addresses.length }, skipped: !addresses.length, note: addresses.length ? undefined : 'Nobody with an email' };
    }

    case 'sms': {
      if (!providers.sms) return { skipped: true, note: 'SMS is not set up for this business' };
      const to = rec?.customer.phone;
      if (!to) return { skipped: true, note: 'The customer has no mobile number' };
      const cap = await customerCapReached(rule.tenantId, to);
      if (cap.reached) return { skipped: true, note: `The customer already got ${cap.cap} message${cap.cap === 1 ? '' : 's'} today` };
      const hold = smsHoldUntil(step.purpose, cap.quiet);
      if (hold) return { wait: hold, sameStep: true, note: step.purpose === 'promotional' ? 'Promotional SMS only go 10 AM–9 PM' : 'Quiet hours' };
      const vars = await varsFor(env, 'customer');
      await sendMessage({ channel: 'sms', to, template: `automation.dlt.${step.dltTemplateId}`, text: fill(step.body, vars) });
      await db().notificationLog.create({ data: { tenantId: rule.tenantId, template: 'customer.automation', channel: 'sms', target: to } });
      await notePaymentReminder(rule, rec, 'sms');
      return { output: { to: rec?.customer.name ?? to } };
    }

    case 'create_task': {
      const vars = await team();
      const assigneeId = step.assignTo.kind === 'role' ? await nextInRole(rule, step.assignTo.roleId) : (await people(step.assignTo, env))[0] ?? null;
      const due = new Date(Date.parse(`${istDay()}T18:00:00+05:30`) + step.dueInDays * DAY);
      const task = await createTask(
        { ...ctx, scope: (env.perms.get('tasks.task.create') as TenantCtx['scope']) ?? 'own' },
        TaskInput.parse({ title: fill(step.title, vars).slice(0, 200), assigneeId, dueAt: due.toISOString(), priority: step.priority, contactId: rec?.entity === 'lead' ? rec.id : undefined, description: `Made by the automation "${rule.name}".` }),
      );
      return { output: { taskId: task.id, assignedTo: (await names(assigneeId ? [assigneeId] : []))[0] ?? null } };
    }

    case 'assign': {
      if (!rec) return { skipped: true, note: 'No record' };
      const userId = await nextInRole(rule, step.roleId);
      if (!userId) return { skipped: true, note: 'Nobody active in that role' };
      if (rec.entity === 'lead') await db().contact.update({ where: { id: rec.id }, data: { ownerId: userId, version: { increment: 1 } } });
      else if (rec.entity === 'ticket') {
        const t = await db().supportTicket.findUniqueOrThrow({ where: { id: rec.id }, select: { status: true } });
        await db().supportTicket.update({ where: { id: rec.id }, data: { assigneeId: userId, status: t.status === 'new' ? 'open' : t.status, version: { increment: 1 } } });
      } else if (rec.entity === 'task') await db().task.update({ where: { id: rec.id }, data: { assigneeId: userId, version: { increment: 1 } } });
      else return { skipped: true, note: 'This record can’t be assigned' };
      await notify(userId, `Assigned to you: ${String(rec.values.customer ?? rec.values.subject ?? rec.values.title ?? ENTITIES[rec.entity].label)}`, `By the automation "${rule.name}"`, rec.appLink.replace(/^https?:\/\/[^/]+/, ''));
      return { output: { assignedTo: (await names([userId]))[0] }, reload: true };
    }

    case 'update_field': {
      if (!rec) return { skipped: true, note: 'No record' };
      const w = ENTITIES[rec.entity].writable.find((f) => f.key === step.field);
      if (!w || !w.options.some((o) => o.value === step.value)) throw new Error('That field can no longer be changed this way');
      if (rec.entity === 'ticket' && step.field === 'priority') await db().supportTicket.update({ where: { id: rec.id }, data: { priority: step.value, version: { increment: 1 } } });
      else if (rec.entity === 'task' && step.field === 'priority') await db().task.update({ where: { id: rec.id }, data: { priority: step.value as never, version: { increment: 1 } } });
      return { output: { [step.field]: step.value }, reload: true };
    }

    case 'report': {
      const rep = REPORTS.find((r) => r.key === step.report)!;
      const ids = await people(step.to, env);
      // Only people allowed to see this list get it
      const members = await db().tenantMember.findMany({ where: { tenantId: rule.tenantId, userId: { in: ids }, status: 'active' }, select: { userId: true, roleId: true, user: { select: { email: true } } } });
      const allowed = [];
      for (const m of members) if ((await getRolePermissions(m.roleId)).has(rep.permission)) allowed.push(m);
      const lines = await reportLines(step.report);
      const title = lines.length ? `${rep.label}: ${lines.length}` : `${rep.label}: none today`;
      const body = lines.slice(0, 30).join('\n') + (lines.length > 30 ? `\n…and ${lines.length - 30} more` : '');
      for (const m of allowed) {
        await notify(m.userId, title, lines.slice(0, 5).join('\n') || undefined, rep.key === 'low_stock' ? '/app/m/purchase/reorder' : rep.key === 'open_tickets' ? '/app/m/support' : '/app/m/billing/dues');
        if (m.user.email && lines.length) await sendMessage({ channel: 'email', to: m.user.email, template: `automation.report.${rep.key}`, subject: title, text: body });
      }
      return { output: { rows: lines.length, to: await names(allowed.map((m) => m.userId)) }, skipped: !allowed.length, note: allowed.length ? undefined : 'Nobody in that role may see this list' };
    }
  }
  return { skipped: true, note: 'Unknown step' };
}

async function reportLines(report: string): Promise<string[]> {
  if (report === 'overdue_invoices') {
    const today = new Date(`${istDay()}T00:00:00Z`);
    const rows = await db().salesDocument.findMany({ where: { kind: 'invoice', status: { in: ['issued', 'partially_paid'] }, dueDate: { lt: today } }, orderBy: { dueDate: 'asc' }, take: 200 });
    return rows.map((d) => {
      const days = Math.round((today.getTime() - d.dueDate!.getTime()) / DAY);
      return `${d.number} · ${(d.buyer as { name?: string }).name ?? ''} · ₹${money(Number(d.totalPaise - d.paidPaise - d.creditedPaise) / 100)} · ${days} day${days === 1 ? '' : 's'} late`;
    });
  }
  if (report === 'low_stock') {
    const rows = await db().$queryRaw<{ name: string; unit: string | null; qty: string; reorder: string }[]>`
      SELECT i.name, i.unit, COALESCE(SUM(b.quantity), 0)::text AS qty, i.reorder_level::text AS reorder
        FROM items i LEFT JOIN stock_balances b ON b.item_id = i.id
       WHERE i.track_stock AND i.is_active AND i.reorder_level IS NOT NULL
       GROUP BY i.id HAVING COALESCE(SUM(b.quantity), 0) < i.reorder_level
       ORDER BY i.name LIMIT 200`;
    return rows.map((r) => `${r.name} · ${Number(r.qty)} ${r.unit ?? ''} left (reorder at ${Number(r.reorder)})`.replace(/\s+\(/, ' ('));
  }
  const rows = await db().supportTicket.findMany({ where: { status: { in: ['new', 'open', 'pending', 'on_hold'] } }, orderBy: { createdAt: 'asc' }, take: 200, select: { number: true, subject: true, priority: true } });
  return rows.map((t) => `${t.number} · ${t.priority} · ${t.subject}`);
}

// ── Test before saving ──

/**
 * Dry run on a real record: whether the conditions hold and what each step would do, with the
 * words filled in. Sends nothing and changes nothing.
 */
export async function previewRule(ctx: TenantCtx, draft: RuleDraft, recordId?: string) {
  const problems = await ruleProblems(ctx, draft);
  const entity = triggerEntity(draft.trigger);
  const id = entity ? (recordId ?? (await latestRecordId(entity))) : null;
  const rec = entity && id ? await loadRecord(entity, id) : null;
  const fakeRule = { id: 'preview', tenantId: ctx.tenantId, ownerUserId: ctx.userId, name: draft.name, state: {} } as unknown as AutomationRule;
  const env = { rule: fakeRule, run: { payload: {} } as unknown as AutomationRun, ctx, rec, perms: await getRolePermissions(ctx.roleId) } as StepEnv;
  const team = await varsFor(env, 'team');
  const cust = await varsFor(env, 'customer');
  const steps = [];
  for (const s of draft.steps) {
    const to = 'to' in s ? s.to : s.type === 'create_task' ? s.assignTo : null;
    const who =
      !to ? null
      : to.kind === 'customer' ? (rec?.customer.name ? `${rec.customer.name}${s.type === 'sms' ? ` (${rec.customer.phone ?? 'no mobile'})` : ` (${rec.customer.email ?? 'no email'})`}` : 'The customer')
      : to.kind === 'address' ? to.address
      : (await names(await people(to as Recipient, env))).join(', ') || 'Nobody yet';
    const v = to?.kind === 'customer' ? cust : team;
    const text =
      s.type === 'notify' ? `${fill(s.title, v)}${s.body ? ` — ${fill(s.body, v)}` : ''}`
      : s.type === 'email' ? `${fill(s.subject, v)}\n\n${fill(s.body, v)}`
      : s.type === 'sms' ? fill(s.body, v)
      : s.type === 'create_task' ? `Task: ${fill(s.title, v)}, due in ${s.dueInDays} day${s.dueInDays === 1 ? '' : 's'}`
      : s.type === 'wait' ? `Wait ${s.hours} hour${s.hours === 1 ? '' : 's'}`
      : s.type === 'webhook' ? `POST to ${s.url}`
      : s.type === 'assign' ? 'Give the record to the next person in the role'
      : s.type === 'update_field' ? `Set ${s.field} to ${s.value}`
      : `Send the list: ${REPORTS.find((r) => r.key === s.report)!.label}`;
    steps.push({ type: s.type, to: who, text });
  }
  return {
    problems,
    record: rec ? { type: rec.entity, id: rec.id, label: String(rec.values.number ?? rec.values.customer ?? rec.values.title ?? rec.values.subject ?? rec.id), values: rec.values } : null,
    conditionsMet: conditionsHold(draft.conditions, rec?.values ?? {}),
    steps,
  };
}

/** Admin: run failed runs again from the step that failed */
export async function retryRuns(tenantId: string, ids: string[]) {
  const out = await db().automationRun.updateMany({ where: { tenantId, id: { in: ids }, status: 'failed' }, data: { status: 'queued', attempts: 0, nextAt: new Date(), finishedAt: null, error: null } });
  return out.count;
}
