import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../kernel/db';
import { AppError, notFound } from '../../kernel/errors';
import { IdParam } from '../../kernel/query';
import { validate } from '../../middleware/request';
import { publicRoute, requirePermission, tenantAuth, tx } from '../../middleware/auth';
import { publicLimiter } from '../../middleware/rateLimit';
import { ENTITIES, EVENT_TRIGGERS, REPORTS, RULE_TEMPLATES, STEP_TYPES, templateVars, type RuleDraft } from '../../contracts/automation';
import { providers } from '../notifications/delivery';
import { audit } from '../audit/service';
import { previewRule, receiveWebhook, retryRuns } from './engine';
import { ReminderSettingsS, SentQuery, listReminders, listSent, previewReminder, saveReminder, testReminder } from './reminders';
import { RuleInput, automationLimits, createRule, deleteRule, draftFromTemplate, listRules, ruleView, scopedRule, setStatus, updateRule } from './rules';

// Automation (phase 2): rules, ready-made templates, a dry-run test, the run log with retry, and
// a business-wide pause. Incoming web calls arrive on a public, unguessable address per rule.

const router = Router();
router.use(tenantAuth);
const VIEW = requirePermission('automation.rule.view');

/** Everything the rule builder offers, and how much of the plan is used */
router.get('/automation/catalogue', VIEW, tx(async (req, res) => {
  const ctx = req.ctx!;
  const limits = await automationLimits(ctx.tenantId);
  const ist = new Date(Date.now() + 330 * 60_000);
  const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000);
  const [active, runs, settings] = await Promise.all([
    db().automationRule.count({ where: { tenantId: ctx.tenantId, status: 'active' } }),
    db().automationRun.count({ where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart }, status: { notIn: ['skipped', 'cancelled'] } } }),
    db().automationSettings.findUnique({ where: { tenantId: ctx.tenantId } }),
  ]);
  res.json({
    entities: ENTITIES,
    events: EVENT_TRIGGERS,
    steps: STEP_TYPES,
    reports: REPORTS,
    templates: RULE_TEMPLATES.map(({ key, name, description, roles }) => ({ key, name, description, roles })),
    channels: { email: true, sms: providers.sms },
    limits: { ...limits, activeRules: limits.activeRules, active, runsThisMonth: runs },
    paused: !!settings?.paused,
  });
}));

// ── Auto reminders (the simple screen) ──

const KeyParam = z.object({ key: z.string().max(40) });

router.get('/automation/reminders', VIEW, tx(async (req, res) => {
  res.json(await listReminders(req.ctx!));
}));

router.put('/automation/reminders/:key', requirePermission('automation.rule.edit'), validate(KeyParam, 'params'), validate(z.object({ on: z.boolean(), settings: ReminderSettingsS })), tx(async (req, res) => {
  res.json(await saveReminder(req.ctx!, String(req.params.key), req.body.on, req.body.settings));
}));

router.post('/automation/reminders/:key/preview', VIEW, validate(KeyParam, 'params'), validate(z.object({ settings: ReminderSettingsS })), tx(async (req, res) => {
  res.json(await previewReminder(req.ctx!, String(req.params.key), req.body.settings));
}));

router.post('/automation/reminders/:key/test', VIEW, validate(KeyParam, 'params'), validate(z.object({ settings: ReminderSettingsS })), tx(async (req, res) => {
  res.json(await testReminder(req.ctx!, String(req.params.key), req.body.settings));
}));

router.get('/automation/sent', VIEW, validate(SentQuery, 'query'), tx(async (req, res) => {
  res.json(await listSent(req.ctx!, req.query as unknown as z.infer<typeof SentQuery>));
}));

router.get('/automation/rules', VIEW, tx(async (req, res) => {
  res.json(await listRules(req.ctx!));
}));

router.get('/automation/rules/:id', VIEW, validate(IdParam, 'params'), tx(async (req, res) => {
  const r = await scopedRule(req.ctx!, String(req.params.id));
  const canEdit = req.ctx!.scope === 'all' || r.ownerUserId === req.ctx!.userId;
  res.json({ ...ruleView(r, { secrets: canEdit }), vars: templateVars(r.trigger as never) });
}));

router.post('/automation/rules', requirePermission('automation.rule.create'), validate(RuleInput.extend({ templateKey: z.string().max(40).optional() })), tx(async (req, res) => {
  const { templateKey, ...rule } = req.body;
  res.status(201).json(ruleView(await createRule(req.ctx!, rule, templateKey), { secrets: true }));
}));

router.put('/automation/rules/:id', requirePermission('automation.rule.edit'), validate(IdParam, 'params'), validate(RuleInput.extend({ version: z.number().int() })), tx(async (req, res) => {
  const { version, ...rule } = req.body;
  res.json(ruleView(await updateRule(req.ctx!, String(req.params.id), rule, version), { secrets: true }));
}));

router.post('/automation/rules/:id/status', requirePermission('automation.rule.edit'), validate(IdParam, 'params'), validate(z.object({ active: z.boolean() })), tx(async (req, res) => {
  res.json(ruleView(await setStatus(req.ctx!, String(req.params.id), req.body.active)));
}));

router.delete('/automation/rules/:id', requirePermission('automation.rule.delete'), validate(IdParam, 'params'), tx(async (req, res) => {
  await deleteRule(req.ctx!, String(req.params.id));
  res.status(204).end();
}));

/** A template filled with this business's roles, to open in the builder (not saved yet) */
router.get('/automation/templates/:key', requirePermission('automation.rule.create'), validate(z.object({ key: z.string().max(40) }), 'params'), tx(async (req, res) => {
  res.json(await draftFromTemplate(req.ctx!, String(req.params.key)));
}));

/** Recent records of a kind, to pick one to test a rule on */
router.get('/automation/records', VIEW, validate(z.object({ entity: z.enum(Object.keys(ENTITIES) as [string, ...string[]]) }), 'query'), tx(async (req, res) => {
  const entity = String(req.query.entity) as keyof typeof ENTITIES;
  const recent = { orderBy: { createdAt: 'desc' as const }, take: 20 };
  const rows: { id: string; label: string }[] =
    entity === 'invoice' ? (await db().salesDocument.findMany({ where: { kind: 'invoice', status: { not: 'draft' } }, select: { id: true, number: true, buyer: true }, ...recent })).map((d) => ({ id: d.id, label: `${d.number ?? 'Invoice'} · ${(d.buyer as { name?: string }).name ?? ''}` }))
    : entity === 'lead' ? (await db().contact.findMany({ where: { type: 'lead' }, select: { id: true, name: true }, ...recent })).map((c) => ({ id: c.id, label: c.name }))
    : entity === 'ticket' ? (await db().supportTicket.findMany({ select: { id: true, number: true, subject: true }, ...recent })).map((t) => ({ id: t.id, label: `${t.number} · ${t.subject}` }))
    : entity === 'task' ? (await db().task.findMany({ select: { id: true, title: true }, ...recent })).map((t) => ({ id: t.id, label: t.title }))
    : (await db().appointment.findMany({ where: { kind: 'appointment' }, select: { id: true, title: true }, ...recent })).map((a) => ({ id: a.id, label: a.title }));
  res.json({ data: rows });
}));

/** Dry run: what the rule would do on a real record, sending nothing */
router.post('/automation/rules/test', VIEW, validate(z.object({ rule: RuleInput, recordId: z.string().uuid().optional() })), tx(async (req, res) => {
  res.json(await previewRule(req.ctx!, req.body.rule as RuleDraft, req.body.recordId));
}));

// ── Runs ──

const RunQuery = z.object({
  ruleId: z.string().uuid().optional(),
  status: z.enum(['queued', 'running', 'waiting', 'done', 'failed', 'skipped', 'cancelled']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
});

router.get('/automation/runs', VIEW, validate(RunQuery, 'query'), tx(async (req, res) => {
  const ctx = req.ctx!;
  const q = req.query as unknown as z.infer<typeof RunQuery>;
  const own = ctx.scope === 'all' ? undefined : (await db().automationRule.findMany({ where: { tenantId: ctx.tenantId, ownerUserId: ctx.userId }, select: { id: true } })).map((r) => r.id);
  const where = { tenantId: ctx.tenantId, status: q.status, ruleId: q.ruleId ? (own && !own.includes(q.ruleId) ? '00000000-0000-0000-0000-000000000000' : q.ruleId) : own ? { in: own } : undefined };
  const [rows, total, counts] = await Promise.all([
    db().automationRun.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    db().automationRun.count({ where }),
    db().automationRun.groupBy({ by: ['status'], where: { ...where, status: undefined }, _count: true }),
  ]);
  const rules = await db().automationRule.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ruleId))] } }, select: { id: true, name: true } });
  res.json({
    data: rows.map((r) => ({ id: r.id, ruleId: r.ruleId, rule: rules.find((x) => x.id === r.ruleId)?.name ?? null, status: r.status, recordType: r.recordType, recordId: r.recordId, trigger: r.triggerKey.split(':')[0], step: r.stepIndex, attempts: r.attempts, error: r.error, nextAt: r.nextAt, at: r.createdAt, finishedAt: r.finishedAt })),
    total,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    page: q.page,
    pageSize: q.pageSize,
  });
}));

router.get('/automation/runs/:id', VIEW, validate(IdParam, 'params'), tx(async (req, res) => {
  const run = await db().automationRun.findUnique({ where: { id: String(req.params.id) } });
  if (!run) throw notFound('Run');
  const rule = await scopedRule(req.ctx!, run.ruleId);
  const steps = await db().automationRunStep.findMany({ where: { runId: run.id }, orderBy: [{ stepNo: 'asc' }, { at: 'asc' }] });
  res.json({ ...run, rule: { id: rule.id, name: rule.name, steps: rule.steps }, steps });
}));

router.post('/automation/runs/retry', requirePermission('automation.rule.edit'), validate(z.object({ ids: z.array(z.string().uuid()).min(1).max(500) })), tx(async (req, res) => {
  const ctx = req.ctx!;
  let ids: string[] = req.body.ids;
  if (ctx.scope !== 'all') {
    const own = new Set((await db().automationRule.findMany({ where: { tenantId: ctx.tenantId, ownerUserId: ctx.userId }, select: { id: true } })).map((r) => r.id));
    ids = (await db().automationRun.findMany({ where: { id: { in: ids } }, select: { id: true, ruleId: true } })).filter((r) => own.has(r.ruleId)).map((r) => r.id);
  }
  const retried = await retryRuns(ctx.tenantId, ids);
  await audit({ action: 'automation.run.retry', entity: 'automation_run', after: { retried } });
  res.json({ retried });
}));

// ── Pause all ──

router.put('/automation/settings', requirePermission('automation.rule.edit'), validate(z.object({ paused: z.boolean() })), tx(async (req, res) => {
  const ctx = req.ctx!;
  if (ctx.scope !== 'all') throw new AppError('PERMISSION_DENIED', 'Only the owner or an admin can pause every automation.');
  const s = await db().automationSettings.upsert({
    where: { tenantId: ctx.tenantId },
    create: { tenantId: ctx.tenantId, paused: req.body.paused, pausedAt: req.body.paused ? new Date() : null, pausedBy: req.body.paused ? ctx.userId : null },
    update: { paused: req.body.paused, pausedAt: req.body.paused ? new Date() : null, pausedBy: req.body.paused ? ctx.userId : null },
  });
  await audit({ action: req.body.paused ? 'automation.paused' : 'automation.resumed', entity: 'automation_settings', entityId: ctx.tenantId });
  res.json({ paused: s.paused });
}));

export default router;

/** Incoming web calls: POST /api/v1/hooks/automation/<token>, any JSON up to 64 KB */
export const publicAutomation = Router();
publicAutomation.post('/hooks/automation/:token', publicRoute, publicLimiter, validate(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/) }), 'params'), async (req, res) => {
  if (JSON.stringify(req.body ?? {}).length > 64_000) throw new AppError('VALIDATION_FAILED', 'The body is larger than 64 KB.');
  const out = await receiveWebhook(String(req.params.token), req.body);
  res.status(out.accepted ? 202 : 404).json(out.accepted ? { accepted: true } : { error: { code: 'NOT_FOUND', message: 'No active rule at this address.' } });
});
