import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db, withTenant } from '../../kernel/db';
import { AppError } from '../../kernel/errors';
import { DateStr } from '../../kernel/query';
import { validate } from '../../middleware/request';
import { requirePermission, tenantAuth, tx } from '../../middleware/auth';
import { AI_FEATURES } from '../../contracts/ai';
import { chat } from './gateway';
import { routing } from './routing';
import { AI_NOTICE, AI_NOTICE_VERSION, QuotaInput, SettingsInput, currentPeriod, effectiveQuality, featureOn, listQuotas, planAi, readSettings, saveQuotas, saveSettings } from './settings';
import { walletSummary } from './wallet';
import { ask, deleteConversation, getConversation, listConversations, rate } from './assistant';
import { captureBill, getCapture, markUsed } from './capture';
import { smartSearch } from './search';
import { MAX_AUDIO_BYTES, serverVoice, transcribe } from './voice';
import { DigestInput, getDigest, saveDigest, sendDigest } from './digest';
import { WriteInput, writeDraft } from './writing';

// AI phase 1: Settings → AI, the credit split, the wallet and usage table, and a streamed
// "Test AI" call that goes through the gateway like every later feature will.

const router = Router();
router.use(tenantAuth);

router.get('/settings/ai', requirePermission('ai.settings.view'), tx(async (req, res) => {
  const ctx = req.ctx!;
  const [settings, plan, cfg] = await Promise.all([readSettings(ctx.tenantId), planAi(ctx.tenantId), routing()]);
  const period = currentPeriod(plan.anchorDay);
  res.json({
    settings,
    plan: { creditsPerMonth: plan.creditsPerMonth, extraCredits: plan.extraCredits ?? 0, features: plan.features, qualities: plan.qualities, byok: plan.byok },
    quality: effectiveQuality(settings.quality, plan.qualities),
    wallet: await walletSummary(ctx.tenantId, ctx.userId, ctx.roleId, period, plan.creditsPerMonth, settings.personCapPct, plan.extraCredits),
    notice: { version: AI_NOTICE_VERSION, text: AI_NOTICE },
    routingVersion: cfg.version,
  });
}));

router.put('/settings/ai', requirePermission('ai.settings.edit'), validate(SettingsInput), tx(async (req, res) => {
  res.json(await saveSettings(req.ctx!, req.body));
}));

router.get('/settings/ai/quotas', requirePermission('ai.settings.view'), tx(async (req, res) => {
  res.json(await listQuotas(req.ctx!));
}));

router.put('/settings/ai/quotas', requirePermission('ai.settings.edit'), validate(QuotaInput), tx(async (req, res) => {
  res.json(await saveQuotas(req.ctx!, req.body));
}));

router.get('/ai/wallet', requirePermission('ai.usage.view'), tx(async (req, res) => {
  const ctx = req.ctx!;
  const [settings, plan] = await Promise.all([readSettings(ctx.tenantId), planAi(ctx.tenantId)]);
  res.json(await walletSummary(ctx.tenantId, ctx.userId, ctx.roleId, currentPeriod(plan.anchorDay), plan.creditsPerMonth, settings.personCapPct, plan.extraCredits));
}));

/** Credits used this period by each person, most first (Settings › AI) */
router.get('/ai/usage/people', requirePermission('ai.settings.view'), tx(async (req, res) => {
  const ctx = req.ctx!;
  const plan = await planAi(ctx.tenantId);
  const from = new Date(`${currentPeriod(plan.anchorDay)}T00:00:00+05:30`);
  const rows = await db().aiRequest.groupBy({ by: ['userId'], where: { tenantId: ctx.tenantId, createdAt: { gte: from }, credits: { gt: 0 } }, _sum: { credits: true }, orderBy: { _sum: { credits: 'desc' } }, take: 10 });
  const people = await db().user.findMany({ where: { id: { in: rows.map((r) => r.userId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  res.json({ data: rows.map((r) => ({ name: people.find((p) => p.id === r.userId)?.name ?? 'Automations', credits: r._sum.credits ?? 0 })) });
}));

const UsageQuery = z.object({
  userId: z.string().uuid().optional(),
  feature: z.enum([...AI_FEATURES, 'test']).optional(),
  status: z.enum(['running', 'ok', 'failed', 'cancelled']).optional(),
  from: DateStr.optional(),
  to: DateStr.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
});

router.get('/ai/usage', requirePermission('ai.usage.view'), validate(UsageQuery, 'query'), tx(async (req, res) => {
  const ctx = req.ctx!;
  const q = req.query as unknown as z.infer<typeof UsageQuery>;
  // "own" scope sees only their own calls, whatever filter was sent
  const userId = ctx.scope === 'all' ? q.userId : ctx.userId;
  const where = {
    tenantId: ctx.tenantId,
    userId,
    feature: q.feature,
    status: q.status,
    createdAt: { gte: q.from ? new Date(`${q.from}T00:00:00+05:30`) : undefined, lt: q.to ? new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000) : undefined },
  };
  const [rows, total] = await Promise.all([
    db().aiRequest.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    db().aiRequest.count({ where }),
  ]);
  const people = await db().user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  res.json({
    data: rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      person: people.find((p) => p.id === r.userId)?.name ?? null,
      userId: r.userId,
      feature: r.feature,
      quality: r.quality,
      model: r.modelKey,
      credits: r.status === 'running' ? r.creditsReserved : r.credits,
      status: r.status,
      ms: r.ms,
      tokensIn: r.tokensIn,
      tokensOut: r.tokensOut,
      traceId: r.traceId,
      error: r.error,
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  });
}));

/**
 * "Test AI" in Settings → AI: one short streamed answer through the gateway. Server-sent events:
 * `token` pieces, then `done` with the credits used. A refusal before the first word is a normal
 * JSON error; one after it is an `error` event.
 */
router.post('/ai/test', requirePermission('ai.settings.edit'), async (req: Request, res: Response) => {
  const ctx = req.ctx!;
  const business = await withTenant(ctx, async () => (await db().tenant.findUnique({ where: { id: ctx.tenantId }, select: { name: true } }))?.name ?? 'your business');
  const stop = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) stop.abort();
  });
  const sse = startSse(res);
  try {
    const out = await chat(ctx, {
      caller: 'test',
      profile: 'chat.fast',
      promptVersion: 'test@1',
      maxOutput: 120,
      messages: [
        { role: 'system', content: 'You are the AI assistant inside AHEAD, a business software for Indian businesses. Answer in one short, friendly sentence. Do not make up any numbers.' },
        { role: 'user', content: `Say that AI is now working for ${business.slice(0, 80)}.` },
      ],
      onToken: (t) => sse.send('token', { t }),
      signal: stop.signal,
    });
    sse.send('done', { requestId: out.requestId, traceId: out.traceId, credits: out.credits, model: out.modelKey });
    sse.end();
  } catch (e) {
    if (!sse.started) throw e;
    sse.send('error', { message: e instanceof AppError ? e.message : 'AI could not answer just now.' });
    sse.end();
  }
});

// ── Ask AHEAD ──

/** Whether Ask AHEAD can be used now by this person: drives the ✦ button and the panel's notices */
router.get('/ai/status', requirePermission('ai.assistant.view'), tx(async (req, res) => {
  const ctx = req.ctx!;
  const [settings, plan] = await Promise.all([readSettings(ctx.tenantId), planAi(ctx.tenantId)]);
  const inPlan = plan.features.includes('assistant');
  const on = settings.enabled && featureOn(settings, 'assistant');
  const wallet = await walletSummary(ctx.tenantId, ctx.userId, ctx.roleId, currentPeriod(plan.anchorDay), plan.creditsPerMonth, settings.personCapPct, plan.extraCredits);
  const usable = (f: 'capture' | 'search' | 'voice' | 'insights' | 'drafting') => settings.enabled && plan.features.includes(f) && featureOn(settings, f);
  // Voice: "server" when a model that hears audio is open at this AI level, else the browser's own speech
  const voice = !usable('voice') ? null : (await serverVoice(effectiveQuality(settings.quality, plan.qualities), settings)) ? 'server' : 'browser';
  res.json({ voice, summary: usable('insights'), writing: usable('drafting'),  available: inPlan && on, inPlan, enabled: settings.enabled, featureOn: featureOn(settings, 'assistant'), capture: usable('capture'), search: usable('search'), left: Math.min(wallet.left, Math.max(0, wallet.mine.cap - wallet.mine.used)), businessLeft: wallet.left });
}));

/**
 * A question, answered from the business's data. Server-sent events: `conversation` (its id),
 * `tool` (what it is checking), `token` (words), `reset` (clear words from a step before tools),
 * `done` (the saved answer: sources, credits, whether the numbers checked out), or `error`.
 */
router.post('/ai/chat', requirePermission('ai.assistant.create'), validate(z.object({ conversationId: z.string().uuid().optional(), message: z.string().trim().min(1, 'Ask something').max(2000) })), async (req: Request, res: Response) => {
  const ctx = req.ctx!;
  const stop = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) stop.abort();
  });
  const sse = startSse(res);
  try {
    const out = await ask(ctx, req.body, {
      conversation: (id) => sse.send('conversation', { id }),
      tool: (status) => sse.send('tool', { status }),
      token: (t) => sse.send('token', { t }),
      reset: () => sse.send('reset', {}),
    }, stop.signal);
    sse.send('done', out);
    sse.end();
  } catch (e) {
    if (!sse.started) throw e;
    sse.send('error', { message: e instanceof AppError ? e.message : 'AI could not answer just now.' });
    sse.end();
  }
});

router.get('/ai/conversations', requirePermission('ai.assistant.view'), tx(async (req, res) => {
  res.json(await listConversations(req.ctx!));
}));

router.get('/ai/conversations/:id', requirePermission('ai.assistant.view'), validate(z.object({ id: z.string().uuid() }), 'params'), tx(async (req, res) => {
  res.json(await getConversation(req.ctx!, String(req.params.id)));
}));

router.delete('/ai/conversations/:id', requirePermission('ai.assistant.view'), validate(z.object({ id: z.string().uuid() }), 'params'), tx(async (req, res) => {
  await deleteConversation(req.ctx!, String(req.params.id));
  res.status(204).end();
}));

router.post('/ai/messages/:id/feedback', requirePermission('ai.assistant.view'), validate(z.object({ id: z.string().uuid() }), 'params'), validate(z.object({ rating: z.enum(['up', 'down']), note: z.string().trim().max(500).optional() })), tx(async (req, res) => {
  res.json(await rate(req.ctx!, String(req.params.id), req.body.rating, req.body.note));
}));

// ── Bill capture and smart search ──

/** Read an uploaded supplier bill (photo or PDF) into a draft for the bill form; nothing is saved as a bill */
router.post('/ai/capture', requirePermission('inventory.supplier_bill.create'), validate(z.object({ fileId: z.string().uuid() })), async (req: Request, res: Response) => {
  res.status(201).json(await captureBill(req.ctx!, req.body.fileId));
});

router.get('/ai/capture/:id', requirePermission('inventory.supplier_bill.create'), validate(z.object({ id: z.string().uuid() }), 'params'), tx(async (req, res) => {
  res.json(await getCapture(req.ctx!, String(req.params.id)));
}));

/** The bill form saved a bill from this capture */
router.post('/ai/capture/:id/used', requirePermission('inventory.supplier_bill.create'), validate(z.object({ id: z.string().uuid() }), 'params'), validate(z.object({ billId: z.string().uuid() })), tx(async (req, res) => {
  res.json(await markUsed(req.ctx!, String(req.params.id), req.body.billId));
}));

/** Find records by meaning; only what the person may open */
router.get('/search/smart', requirePermission('ai.assistant.view'), validate(z.object({ q: z.string().trim().min(2, 'Type at least 2 letters').max(200), limit: z.coerce.number().int().min(1).max(30).default(20) }), 'query'), async (req: Request, res: Response) => {
  res.json(await smartSearch(req.ctx!, String(req.query.q), Number(req.query.limit ?? 20)));
});

/** A short spoken question (WAV, up to 60 seconds) written out as text; the recording is not kept */
router.post('/ai/voice', requirePermission('ai.assistant.view'), express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/wave'], limit: MAX_AUDIO_BYTES }), async (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body)) throw new AppError('BAD_REQUEST', 'Send the recording as audio/wav.');
  res.json(await transcribe(req.ctx!, req.body));
});

// ── Morning summary and writing help ──

/** My morning summary: switch, hour and the latest one */
router.get('/ai/digest', requirePermission('ai.assistant.view'), tx(async (req, res) => {
  res.json(await getDigest(req.ctx!));
}));

router.put('/ai/digest', requirePermission('ai.assistant.view'), validate(DigestInput), tx(async (req, res) => {
  res.json(await saveDigest(req.ctx!, req.body));
}));

/** Make today's summary now and email it to me */
router.post('/ai/digest/now', requirePermission('ai.assistant.view'), async (req: Request, res: Response) => {
  await sendDigest(req.ctx!);
  res.json(await withTenant(req.ctx!, () => getDigest(req.ctx!)));
});

/** A draft message to check and edit; nothing is sent */
router.post('/ai/write', requirePermission('ai.assistant.view'), validate(WriteInput), async (req: Request, res: Response) => {
  res.json(await writeDraft(req.ctx!, req.body));
});

/** Server-sent events that open on the first event, so an early refusal can still be plain JSON */
function startSse(res: Response) {
  const state = { started: false };
  const open = () => {
    if (state.started) return;
    state.started = true;
    res.status(200).set({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.flushHeaders();
  };
  return {
    get started() {
      return state.started;
    },
    send(event: string, data: unknown) {
      open();
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      if (!res.writableEnded) res.end();
    },
  };
}

export default router;
