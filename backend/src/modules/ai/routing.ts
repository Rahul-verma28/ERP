import { prisma } from '../../kernel/db';
import { cache } from '../../kernel/cache';
import { AppError } from '../../kernel/errors';
import { readDoc } from '../../kernel/licence';
import { DEFAULT_ROUTING, routingError, type AiModelDef, type AiProfile, type AiProviderDef, type AiQuality, type AiRoutingConfig } from '../../contracts/ai';
import { licencePublicKey } from '../licensing/service';

// Which models answer a task profile. The Console signs the config and sends it through the
// provisioning API; until one arrives the built-in DEFAULT_ROUTING (OpenRouter) is used.

const KEY = 'ai:routing';

export async function routing(): Promise<AiRoutingConfig> {
  return cache.getOrSet(KEY, async () => {
    const row = await prisma.aiRouting.findUnique({ where: { id: 'current' } });
    if (!row) return DEFAULT_ROUTING;
    return routingError(row.config) ? DEFAULT_ROUTING : (row.config as unknown as AiRoutingConfig);
  });
}

/** Keep a newer signed config from the Console; an older or equal version is ignored */
export async function applyRouting(token: string): Promise<{ applied: boolean; version: number }> {
  let payload: unknown;
  try {
    payload = readDoc(token, licencePublicKey());
  } catch (e) {
    throw new AppError('VALIDATION_FAILED', e instanceof Error ? e.message : 'Bad AI routing config.');
  }
  const bad = routingError(payload);
  if (bad) throw new AppError('VALIDATION_FAILED', `The AI routing config is not valid: ${bad}`);
  const cfg = payload as AiRoutingConfig;
  const held = await prisma.aiRouting.findUnique({ where: { id: 'current' }, select: { version: true } });
  if (held && held.version >= cfg.version) return { applied: false, version: held.version };
  await prisma.aiRouting.upsert({ where: { id: 'current' }, create: { id: 'current', version: cfg.version, token, config: cfg as never }, update: { version: cfg.version, token, config: cfg as never, receivedAt: new Date() } });
  cache.del(KEY);
  return { applied: true, version: cfg.version };
}

export interface Candidate {
  model: AiModelDef;
  provider: AiProviderDef;
}

export interface RouteRules {
  quality: AiQuality;
  allowFreeModels: boolean;
  indiaOnly: boolean;
  needsTools?: boolean;
  needsVision?: boolean;
  needsAudio?: boolean;
}

/**
 * The models to try, in order: the profile's list at the quality level, free models added last
 * only when the owner allows them, then filtered by the business's data rules and what the call
 * needs, and models that keep failing are skipped for a while.
 */
export function candidates(cfg: AiRoutingConfig, profile: AiProfile, rules: RouteRules): Candidate[] {
  const levels = cfg.profiles[profile];
  if (!levels) return [];
  const keys = [...levels[rules.quality]];
  if (rules.quality !== 'free' && rules.allowFreeModels) keys.push(...levels.free);
  const out: Candidate[] = [];
  for (const k of [...new Set(keys)]) {
    const model = cfg.models.find((m) => m.key === k);
    const provider = model && cfg.providers.find((p) => p.key === model.provider);
    if (!model || !provider || !model.active) continue;
    if (rules.indiaOnly && model.dataRegion !== 'in') continue;
    // Paid levels never send business data to a provider that may train on it, unless allowed
    if (model.mayTrain && rules.quality !== 'free' && !rules.allowFreeModels) continue;
    if (rules.needsTools && !model.tools) continue;
    if (rules.needsVision && !model.vision) continue;
    if (rules.needsAudio && !model.audio) continue;
    if (resting(model.key)) continue;
    out.push({ model, provider });
  }
  return out;
}

// ── Model health: 5 failures inside a minute rests a model for 2 minutes (per server) ──
const failures = new Map<string, number[]>();
const restUntil = new Map<string, number>();

export function recordFailure(modelKey: string, now = Date.now()) {
  const recent = (failures.get(modelKey) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  failures.set(modelKey, recent);
  if (recent.length >= 5) {
    restUntil.set(modelKey, now + 120_000);
    failures.set(modelKey, []);
  }
}
export const recordSuccess = (modelKey: string) => failures.delete(modelKey);
/** The provider no longer has this model: skip it for a while (its backup answers) */
export const restModel = (modelKey: string, ms: number, now = Date.now()) => restUntil.set(modelKey, now + ms);
/** The model just answered a test: use it again at once */
export const wakeModel = (modelKey: string) => {
  failures.delete(modelKey);
  restUntil.delete(modelKey);
};
export const resting = (modelKey: string, now = Date.now()) => (restUntil.get(modelKey) ?? 0) > now;
/** Tests only */
export const resetHealth = () => {
  failures.clear();
  restUntil.clear();
};
