import type { AiModelDef, AiModelTest, AiProviderDef } from '../../contracts/ai';
import { AppError } from '../../kernel/errors';
import { classify, clearProblems, providerWords } from './health';
import { embedTexts, openAiCompatible, type ChatAdapter, type ChatUsage } from './providers/openaiCompatible';
import { routing, wakeModel } from './routing';
import { TEST_NUMBER, TEST_PICTURE, testRecording } from './testMedia';

// "Test" on the Console's Models page. The provider keys live only on this server, so the Console
// asks and this server calls the model: a short answer, and whatever else the model is meant to do
// (look something up, read a picture, take a recording, make search vectors). Paid by AHEAD; no
// business's credits are touched and nothing about a business is sent.

const LIMIT_MS = 30_000;
/** Room for a model that thinks before it answers */
const MAX_OUTPUT = 800;

type Check = AiModelTest['checks'][number] & { costUsd: number; /** Why the call itself failed */ why?: string };
/** What was being tried, to say what failed when the rest works */
const TRYING: Record<Check['key'], string> = { answer: 'Answering', lookup: 'Looking up business data', picture: 'Reading a picture', recording: 'Taking a recording', search: 'Making search vectors' };
interface Api {
  chat: ChatAdapter['chat'];
  embed(texts: string[], signal: AbortSignal): Promise<{ vectors: number[][]; usage: ChatUsage }>;
}
let apiOverride: ((p: AiProviderDef, m: AiModelDef) => Api) | null = null;
/** Tests only: a fake provider */
export const setTestApi = (fn: typeof apiOverride) => {
  apiOverride = fn;
};
const apiFor = (p: AiProviderDef, m: AiModelDef): Api => (apiOverride ? apiOverride(p, m) : { chat: openAiCompatible(p, m).chat, embed: (texts, signal) => embedTexts(p, m, texts, signal) });

/** Why a call failed, for the person at the Console */
function why(e: unknown, m: AiModelDef, p: AiProviderDef): string {
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return `No answer in ${LIMIT_MS / 1000} seconds. It may be busy: try again, or pick a faster model.`;
  const k = classify(e);
  if (k.problem === 'no_balance') return `${p.key}’s balance is too low for this. Top it up, then test again.`;
  if (k.problem === 'bad_key') return `The ${p.key} key on the ERP server is missing or wrong (${p.keyRef}).`;
  if (k.problem === 'unreachable') return `The ERP server can’t reach ${p.key}.`;
  if (k.problem === 'model_gone') return `${p.key} doesn’t have ${m.model}, or it can’t do this. Pick another model.`;
  const text = providerWords(e instanceof Error ? e.message : String(e)).slice(0, 160);
  if (/ 429\b/.test(text) || (e as { status?: number }).status === 429) return `${p.key} is busy or over its limit for this model. Try again in a minute.`;
  if (/empty answer/.test(text)) return 'It answered with nothing. Pick another model.';
  return text || 'It could not answer.';
}

export async function testModel(m: AiModelDef): Promise<AiModelTest> {
  // Only a provider from the signed routing config: a key is never sent to an address in the request
  const provider = (await routing()).providers.find((p) => p.key === m.provider);
  if (!provider) throw new AppError('VALIDATION_FAILED', `The ERP doesn’t know the provider ${m.provider}. Save a version with it first.`);
  const api = apiFor(provider, m);
  const started = Date.now();
  const paid = (u: ChatUsage) => u.costUsd ?? (m.free ? 0 : (u.tokensIn * m.costIn + u.tokensOut * m.costOut) / 1e6);

  const run = async (key: Check['key'], call: (signal: AbortSignal) => Promise<{ ok: boolean; note: string; usage: ChatUsage }>): Promise<Check> => {
    try {
      const out = await call(AbortSignal.timeout(LIMIT_MS));
      return { key, ok: out.ok, note: out.note, costUsd: paid(out.usage) };
    } catch (e) {
      const reason = why(e, m, provider);
      return { key, ok: false, note: `${TRYING[key]}: ${reason}`, why: reason, costUsd: 0 };
    }
  };

  const jobs: Promise<Check>[] = [];
  if (m.kind === 'embedding') {
    jobs.push(run('search', async (signal) => {
      const r = await api.embed(['unpaid invoices', 'customers who owe money'], signal);
      const size = r.vectors[0]?.length ?? 0;
      const ok = r.vectors.length === 2 && size > 0 && (!m.dims || m.dims === size);
      return { ok, usage: r.usage, note: ok ? `Makes search vectors (${size} numbers each)` : `Its vectors have ${size} numbers, not ${m.dims}. Smart search needs ${m.dims}.` };
    }));
  } else {
    if (m.kind !== 'stt') {
      jobs.push(run('answer', async (signal) => {
        const r = await api.chat({ messages: [{ role: 'user', content: 'What is 7 plus 5? Reply with only the number.' }], maxOutput: MAX_OUTPUT }, null, signal);
        const ok = /\b12\b/.test(r.text);
        return { ok, usage: r.usage, note: ok ? 'Answers correctly' : `Asked 7 + 5, it said “${r.text.trim().slice(0, 40)}”` };
      }));
      if (m.tools) {
        jobs.push(run('lookup', async (signal) => {
          const r = await api.chat({
            messages: [{ role: 'system', content: 'Use the function to find the answer. Never guess.' }, { role: 'user', content: 'How many units of Blue Pen are in stock?' }],
            maxOutput: MAX_OUTPUT,
            tools: [{ name: 'stock_of', description: 'Units in stock of one item', parameters: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'] } }],
          }, null, signal);
          const call = r.toolCalls.find((c) => c.function.name === 'stock_of');
          let item = '';
          try {
            item = String((JSON.parse(call?.function.arguments || '{}') as { item?: unknown }).item ?? '');
          } catch { /* not JSON: not usable */ }
          const ok = /pen/i.test(item);
          return { ok, usage: r.usage, note: ok ? 'Looks up business data' : 'It doesn’t look up business data, so Ask AHEAD can’t use it' };
        }));
      }
    }
    if (m.vision || m.kind === 'vision') {
      jobs.push(run('picture', async (signal) => {
        const r = await api.chat({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Which number is in this picture? Reply with only the number.' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${TEST_PICTURE}` } }] }], maxOutput: MAX_OUTPUT }, null, signal);
        const ok = r.text.replace(/[\s,]/g, '').includes(TEST_NUMBER);
        return { ok, usage: r.usage, note: ok ? 'Reads a picture' : `It misread the test picture (said “${r.text.trim().slice(0, 40)}”)` };
      }));
    }
    if (m.audio || m.kind === 'stt') {
      jobs.push(run('recording', async (signal) => {
        try {
          const r = await api.chat({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Is this speech or a tone? Reply with one word.' }, { type: 'input_audio', input_audio: { data: testRecording(), format: 'wav' } }] }], maxOutput: MAX_OUTPUT }, null, signal);
          return { ok: true, usage: r.usage, note: 'Takes a recording' };
        } catch (e) {
          // Nothing to write out of a tone is a fair answer: the recording was taken
          if (e instanceof Error && /empty answer/.test(e.message)) return { ok: true, usage: { tokensIn: 0, tokensOut: 0 }, note: 'Takes a recording' };
          throw e;
        }
      }));
    }
  }
  const done = await Promise.all(jobs);
  const bad = done.filter((c) => !c.ok);
  // It works again: the gateway stops resting it and the Console's warning goes away
  if (!bad.length) {
    wakeModel(m.key);
    clearProblems(m.key, provider.key);
  }
  // Everything failed: the reason once is enough. Some of it works: say which part doesn't.
  const notes = [...new Set(bad.map((c) => (bad.length === done.length ? (c.why ?? c.note) : c.note)))];
  return {
    ok: !bad.length,
    message: bad.length ? notes.map((n) => n.replace(/\.$/, '')).join('. ') + '.' : `${done.map((c, i) => (i ? c.note.toLowerCase() : c.note)).join(', ')}.`,
    checks: done.map(({ key, ok, note }) => ({ key, ok, note })),
    ms: Date.now() - started,
    costUsd: Math.round(done.reduce((t, c) => t + c.costUsd, 0) * 1e6) / 1e6,
    at: new Date().toISOString(),
  };
}
