import { prisma, withTenant } from '../../kernel/db';
import { AppError } from '../../kernel/errors';
import type { TenantCtx } from '../../kernel/context';
import { costOf, creditsFor, type AiCaller, type AiProfile } from '../../contracts/ai';
import { aiGuard, currentPeriod, planAi } from './settings';
import { candidates, recordFailure, recordSuccess, restModel, routing, type Candidate } from './routing';
import { classify, clearProblems, noteProblem } from './health';
import { creditAlert, creditsRanOut } from './alerts';
import { embedTexts, openAiCompatible, ProviderError, type ChatAdapter, type ChatMessage, type ChatUsage, type ToolCall, type ToolSpec } from './providers/openaiCompatible';
import { reserve, settle } from './wallet';
import type { AiFlag } from './guard';

// The AI gateway: the only code that calls a model. For each call it checks the plan, the owner's
// switches and the person's role (the route), reserves credits, tries the profile's models in
// order with fallback, then charges what was really used and logs the call (never the text).

export interface ChatCall {
  caller: AiCaller;
  profile: AiProfile;
  /** Which prompt made this call, e.g. "test@1"; logged on every request */
  promptVersion: string;
  messages: ChatMessage[];
  maxOutput: number;
  json?: boolean;
  /** Functions the model may call; only models that can use tools are tried */
  tools?: ToolSpec[];
  needsTools?: boolean;
  needsVision?: boolean;
  needsAudio?: boolean;
  /** Streaming: called with each piece of text as it arrives */
  onToken?: (t: string) => void;
  /** The user pressed Stop or left */
  signal?: AbortSignal;
  /** Safety notes for the call log, e.g. an injection attempt found in the question */
  flags?: AiFlag[];
}

export interface ChatOutcome {
  text: string;
  requestId: string;
  traceId: string;
  credits: number;
  modelKey: string;
  toolCalls: ToolCall[];
}

/** Per-attempt time limit; a model that does not answer in time is skipped */
const ATTEMPT_MS = 60_000;
/** No new attempt starts after this, so a person never waits minutes for a refusal */
const TOTAL_MS = 90_000;
/** A model the provider no longer has rests this long */
const GONE_REST_MS = 30 * 60_000;
export const PAUSED_MESSAGE = 'AI is paused on AHEAD’s side just now. The AHEAD team has been told. No credits were used.';

let adapterOverride: ((c: Candidate) => ChatAdapter) | null = null;
/** Tests only: answer with a fake model */
export const setAdapterOverride = (fn: typeof adapterOverride) => {
  adapterOverride = fn;
};
const adapterFor = (c: Candidate): ChatAdapter => (adapterOverride ? adapterOverride(c) : openAiCompatible(c.provider, c.model));

/** Rough token count from text (over-counts a little, which is the safe side for a reservation) */
/** A picture or PDF page counts as this many tokens when holding credits */
const PART_TOKENS = 1800;
const contentTokens = (c: ChatMessage['content']) =>
  typeof c === 'string' || c === null ? Math.ceil((c ?? '').length / 3) : c.reduce((n, p) => n + (p.type === 'text' ? Math.ceil(p.text.length / 3) : p.type === 'input_audio' ? Math.ceil((p.input_audio.data.length * 0.75) / 1000) + 50 : PART_TOKENS), 0);
export const estimateTokens = (messages: ChatMessage[], tools: ToolSpec[] = []) =>
  messages.reduce((n, m) => n + contentTokens(m.content) + ('tool_calls' in m && m.tool_calls ? Math.ceil(JSON.stringify(m.tool_calls).length / 3) : 0) + 8, 0) + Math.ceil(JSON.stringify(tools).length / 3);

export async function chat(ctx: TenantCtx, call: ChatCall): Promise<ChatOutcome> {
  const started = Date.now();
  const { plan, settings, quality, period } = await withTenant(ctx, () => aiGuard(ctx, call.caller));
  const cfg = await routing();
  const list = candidates(cfg, call.profile, { quality, allowFreeModels: settings.allowFreeModels, indiaOnly: settings.indiaOnly, needsTools: call.needsTools || !!call.tools?.length, needsVision: call.needsVision, needsAudio: call.needsAudio });
  if (!list.length) throw new AppError('PROVIDER_UNAVAILABLE', 'No AI model is available for this right now. Try again in a few minutes.');

  // Hold enough for the most expensive model that might answer, at the longest answer allowed
  const tokensIn = estimateTokens(call.messages, call.tools);
  const worst = Math.max(...list.map((c) => creditsFor(costOf(c.model, tokensIn, Math.min(call.maxOutput, c.model.maxOutput)), cfg.usdToInr, c.model.markup)));
  const req = await withTenant(ctx, () =>
    reserve({ tenantId: ctx.tenantId, userId: ctx.userId, roleId: ctx.roleId, period, allowance: plan.creditsPerMonth, extraCredits: plan.extraCredits, personCapPct: settings.personCapPct, credits: worst, feature: call.caller, profile: call.profile, quality, promptVersion: call.promptVersion, flags: call.flags }),
  ).catch((e) => {
    // The business's credits (not one person's share) ran out: tell the owner once
    if (e instanceof AppError && e.code === 'LIMIT_REACHED' && !(e.details as { scope?: string } | undefined)?.scope) void creditsRanOut(ctx.tenantId, period);
    throw e;
  });

  let text = '';
  let firstTokenMs: number | null = null;
  let attempts = 0;
  let lastError = '';
  let providerDown = false;
  const deadProviders = new Set<string>();
  const onToken = call.onToken
    ? (t: string) => {
        if (firstTokenMs === null) firstTokenMs = Date.now() - started;
        text += t;
        call.onToken!(t);
      }
    : null;

  for (const c of list) {
    if (call.signal?.aborted) break;
    // No balance, a wrong key or no connection: that provider's other models can't answer either
    if (deadProviders.has(c.provider.key)) continue;
    if (attempts > 0 && Date.now() - started > TOTAL_MS) break;
    attempts++;
    const timeout = AbortSignal.timeout(ATTEMPT_MS);
    const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
    try {
      const out = await adapterFor(c).chat({ messages: call.messages, maxOutput: call.maxOutput, json: call.json, tools: call.tools }, onToken, signal);
      recordSuccess(c.model.key);
      clearProblems(c.model.key, c.provider.key);
      const usage = filled(out.usage, tokensIn, out.text);
      const credits = creditsFor(usage.costUsd ?? costOf(c.model, usage.tokensIn, usage.tokensOut), cfg.usdToInr, c.model.markup);
      const done = await withTenant(ctx, () => settle(req.id, { status: 'ok', credits, modelKey: c.model.key, tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, costUsd: usage.costUsd ?? costOf(c.model, usage.tokensIn, usage.tokensOut), ms: Date.now() - started, firstTokenMs, attempts }));
      void creditAlert(ctx.tenantId, done);
      return { text: out.text, requestId: req.id, traceId: req.traceId, credits: done?.credits ?? credits, modelKey: c.model.key, toolCalls: out.toolCalls };
    } catch (e) {
      if (call.signal?.aborted) {
        // Stopped by the person: charge only what was produced
        const usage = filled({ tokensIn: 0, tokensOut: 0 }, tokensIn, text);
        const cost = costOf(c.model, usage.tokensIn, usage.tokensOut);
        await withTenant(ctx, () => settle(req.id, { status: 'cancelled', credits: text ? creditsFor(cost, cfg.usdToInr, c.model.markup) : 0, modelKey: c.model.key, tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, costUsd: cost, ms: Date.now() - started, firstTokenMs, attempts }));
        throw new AppError('CONFLICT', 'Stopped.');
      }
      lastError = e instanceof Error ? e.message : String(e);
      const k = classify(e);
      providerDown = k.scope === 'provider';
      if (k.scope === 'provider') {
        deadProviders.add(c.provider.key);
        noteProblem('provider', c.provider.key, k.problem!, lastError);
      } else if (k.scope === 'model') {
        restModel(c.model.key, GONE_REST_MS);
        noteProblem('model', c.model.key, k.problem!, lastError);
      } else recordFailure(c.model.key);
      // Once words reached the person, another model cannot carry on the same answer
      if (text || !(e instanceof ProviderError || timeout.aborted)) break;
    }
  }
  await withTenant(ctx, () => settle(req.id, { status: 'failed', credits: 0, ms: Date.now() - started, firstTokenMs, attempts, error: lastError || 'Stopped' }));
  throw new AppError('PROVIDER_UNAVAILABLE', providerDown ? PAUSED_MESSAGE : 'AI could not answer just now. No credits were used. Try again in a minute.', { traceId: req.traceId });
}

/** Providers that report no usage: count from the text */
function filled(u: ChatUsage, tokensInEstimate: number, text: string): ChatUsage {
  return {
    tokensIn: u.tokensIn || tokensInEstimate,
    tokensOut: u.tokensOut || Math.ceil(text.length / 4),
    costUsd: u.costUsd,
  };
}

// ── Embeddings (smart search) ──

/** The one embedding model of this installation: the first active model of embed.default's economy list */
export async function embeddingModel() {
  const cfg = await routing();
  const list = candidates(cfg, 'embed.default', { quality: 'economy', allowFreeModels: false, indiaOnly: false });
  return list[0] ?? null;
}

const normalize = (v: number[]) => {
  const len = Math.sqrt(v.reduce((t, x) => t + x * x, 0)) || 1;
  return v.map((x) => Math.round((x / len) * 1e6) / 1e6);
};

/**
 * Vectors for texts (unit length, so a dot product is the cosine), in batches of 64. Search and
 * indexing cost AHEAD fractions of a paisa, so they use no credits; each call is still logged.
 */
export async function embed(tenantId: string, userId: string | null, texts: string[], caller: 'search' | 'index'): Promise<{ vectors: number[][]; modelKey: string }> {
  const c = await embeddingModel();
  if (!c) throw new AppError('PROVIDER_UNAVAILABLE', 'Smart search is not set up yet.');
  const cfg = await routing();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64).map((t) => t.slice(0, 2000));
    const started = Date.now();
    try {
      const r = adapterOverride ? { vectors: batch.map((t) => fakeVector(t)), usage: { tokensIn: 0, tokensOut: 0 } as ChatUsage } : await embedTexts(c.provider, c.model, batch, AbortSignal.timeout(30_000));
      recordSuccess(c.model.key);
      clearProblems(c.model.key, c.provider.key);
      out.push(...r.vectors.map(normalize));
      const cost = r.usage.costUsd ?? costOf(c.model, r.usage.tokensIn, 0);
      await logFree(tenantId, userId, caller, c.model.key, r.usage.tokensIn, cost, Date.now() - started, cfg.usdToInr);
    } catch (e) {
      const k = classify(e);
      if (k.scope === 'attempt') recordFailure(c.model.key);
      else noteProblem(k.scope, k.scope === 'provider' ? c.provider.key : c.model.key, k.problem!, e instanceof Error ? e.message : String(e));
      throw e instanceof AppError ? e : new AppError('PROVIDER_UNAVAILABLE', k.scope === 'provider' ? 'Smart search is paused on AHEAD’s side just now. The AHEAD team has been told.' : 'Smart search could not run just now. Try again in a minute.');
    }
  }
  return { vectors: out, modelKey: c.model.key };
}

/** A call that uses no credits, logged for the usage report */
async function logFree(tenantId: string, userId: string | null, caller: string, modelKey: string, tokensIn: number, costUsd: number, ms: number, _usdToInr: number) {
  // The business's credit period (its plan's anchor day), so the usage report counts it
  const period = new Date(`${currentPeriod((await planAi(tenantId)).anchorDay)}T00:00:00Z`);
  await prisma.aiRequest.create({
    data: { tenantId, userId, feature: caller === 'index' ? 'search' : caller, profile: 'embed.default', quality: 'economy', modelKey, promptVersion: `${caller}@1`, traceId: crypto.randomUUID(), status: 'ok', periodStart: period, tokensIn, credits: 0, costUsd, ms, finishedAt: new Date() },
  });
}

/** Tests: a stable fake vector from the words, so similar texts score higher */
function fakeVector(text: string): number[] {
  const v = new Array(64).fill(0);
  for (const w of text.toLowerCase().split(/\W+/).filter(Boolean)) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 64] += 1;
  }
  return v;
}
