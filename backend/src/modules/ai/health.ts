import { ProviderError } from './providers/openaiCompatible';
import { consoleApi, hasConsole } from '../../kernel/consoleClient';

// What is wrong with an AI provider or model right now, seen by this server, so the gateway stops
// trying what cannot work and the AHEAD team is told (the Console's AI pages show it).
//
//   provider-wide: no balance (402), a wrong or missing key (401/403), not reachable
//     → the other models of that provider are not tried; the person is told AI is paused
//   model gone: the provider no longer has the model (404, or 400 naming the model)
//     → the model rests 30 minutes and its backup answers
//   anything else (busy 429, 5xx, too slow, empty answer) → the next model is tried

export type AiProblem = 'no_balance' | 'bad_key' | 'unreachable' | 'model_gone';
export interface AiHealthEntry {
  kind: 'provider' | 'model';
  key: string;
  problem: AiProblem;
  detail: string;
  firstAt: string;
  lastAt: string;
  count: number;
}

/** How long a problem is still shown after it was last seen */
const SHOWN_MS = 2 * 3_600_000;
/** Tell the Console at once, at most this often */
const PUSH_EVERY_MS = 15 * 60_000;
const problems = new Map<string, AiHealthEntry>();
let pushedAt = 0;

/** What a failed call says about the provider or the model */
export function classify(e: unknown): { scope: 'provider' | 'model' | 'attempt'; problem?: AiProblem } {
  if (!(e instanceof ProviderError)) return { scope: 'attempt' };
  const s = e.status;
  if (s === 402) return { scope: 'provider', problem: 'no_balance' };
  if (s === 401 || s === 403 || /^No key set/.test(e.message)) return { scope: 'provider', problem: 'bad_key' };
  if (s === undefined && /^Could not reach/.test(e.message)) return { scope: 'provider', problem: 'unreachable' };
  if (s === 404 || (s === 400 && /model|no endpoints|not a valid|deprecated|unavailable/i.test(e.message))) return { scope: 'model', problem: 'model_gone' };
  return { scope: 'attempt' };
}

/** Only the provider's own words (its JSON also carries account ids) */
export const providerWords = (detail: string) => /"message"\s*:\s*"([^"]{1,200})"/.exec(detail)?.[1] ?? detail.replace(/\{.*\}/s, '').trim();

export function noteProblem(kind: AiHealthEntry['kind'], key: string, problem: AiProblem, detail: string, now = new Date()) {
  const id = `${kind}:${key}`;
  const was = problems.get(id);
  const fresh = !was || was.problem !== problem;
  detail = providerWords(detail);
  problems.set(id, { kind, key, problem, detail: detail.slice(0, 200), firstAt: fresh ? now.toISOString() : was.firstAt, lastAt: now.toISOString(), count: fresh ? 1 : was.count + 1 });
  console.error(`[ai] ${kind} ${key}: ${problem} (${detail.slice(0, 120)})`);
  if (fresh || now.getTime() - pushedAt > PUSH_EVERY_MS) void pushHealth(now);
}

/** A model answered: it and its provider are fine again */
export function clearProblems(modelKey: string, providerKey: string) {
  const model = problems.delete(`model:${modelKey}`);
  const provider = problems.delete(`provider:${providerKey}`);
  if (model || provider) void pushHealth();
}

/** Problems seen in the last two hours */
export function aiHealth(now = Date.now()): AiHealthEntry[] {
  for (const [id, p] of problems) if (now - Date.parse(p.lastAt) > SHOWN_MS) problems.delete(id);
  return [...problems.values()];
}

/** Send what is wrong (or that nothing is) to the Console; the hourly sync sends it too */
export async function pushHealth(now = new Date()) {
  if (!hasConsole() || process.env.NODE_ENV === 'test') return;
  pushedAt = now.getTime();
  await consoleApi('POST', '/ai-health', { at: now.toISOString(), problems: aiHealth(now.getTime()) }, 10_000).catch(() => undefined);
}

/** Tests only */
export const resetProblems = () => problems.clear();
