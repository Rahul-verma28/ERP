import type { AiModelDef, AiProviderDef } from '../../../contracts/ai';

// One adapter for every OpenAI-style chat API: OpenRouter, OpenAI, Groq, DeepSeek, vLLM, Ollama.
// Streams with server-sent events and returns token usage (and OpenRouter's own cost) for billing.

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** A picture or a PDF sent with a question (bill capture) */
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } } | { type: 'file'; file: { filename: string; file_data: string } } | { type: 'input_audio'; input_audio: { data: string; format: 'wav' | 'mp3' } };

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/** A function the model may call (JSON Schema parameters) */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  messages: ChatMessage[];
  maxOutput: number;
  temperature?: number;
  /** Ask for a JSON object back */
  json?: boolean;
  tools?: ToolSpec[];
}

export interface ChatUsage {
  tokensIn: number;
  tokensOut: number;
  /** The provider's own US$ cost when it reports one (OpenRouter does) */
  costUsd?: number;
}

export interface ChatResult {
  text: string;
  usage: ChatUsage;
  /** Functions the model wants called before it answers */
  toolCalls: ToolCall[];
}

/** A failure the gateway may try the next model for (nothing reached the user yet) */
export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface ChatAdapter {
  chat(req: ChatRequest, onToken: ((t: string) => void) | null, signal: AbortSignal): Promise<ChatResult>;
}

/** The key for a provider, read from this server's environment by name; never sent anywhere else */
export function providerKey(p: AiProviderDef): string {
  const key = process.env[p.keyRef];
  if (!key) throw new ProviderError(`No key set for ${p.key} (${p.keyRef})`);
  return key;
}

export function openAiCompatible(provider: AiProviderDef, model: AiModelDef): ChatAdapter {
  return {
    async chat(req, onToken, signal) {
      const stream = !!onToken;
      const body: Record<string, unknown> = {
        model: model.model,
        messages: req.messages,
        max_tokens: Math.min(req.maxOutput, model.maxOutput),
        temperature: req.temperature ?? 0.2,
        stream,
      };
      if (stream) body.stream_options = { include_usage: true };
      if (req.json) body.response_format = { type: 'json_object' };
      if (req.tools?.length) {
        body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
        body.tool_choice = 'auto';
      }
      if (provider.baseUrl.includes('openrouter.ai')) body.usage = { include: true };

      const key = providerKey(provider);
      let res: Response;
      try {
        res = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-title': 'AHEAD ERP' },
          body: JSON.stringify(body),
          signal,
        });
      } catch (e) {
        if (signal.aborted) throw e;
        throw new ProviderError(`Could not reach ${provider.key}`);
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new ProviderError(`${provider.key} answered ${res.status}: ${detail.slice(0, 200)}`, res.status);
      }
      if (!stream) {
        const out = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]; usage?: RawUsage; error?: { message?: string } };
        if (out.error) throw new ProviderError(out.error.message ?? 'Provider error');
        const text = out.choices?.[0]?.message?.content ?? '';
        const toolCalls = (out.choices?.[0]?.message?.tool_calls ?? []).filter((c) => c.function?.name);
        // A reasoning model can spend the whole budget thinking and say nothing: try the next model
        if (!text.trim() && !toolCalls.length) throw new ProviderError(`${model.key} gave an empty answer`);
        return { text, usage: usageFrom(out.usage), toolCalls };
      }
      const out = await readStream(res, onToken!);
      if (!out.text.trim() && !out.toolCalls.length) throw new ProviderError(`${model.key} gave an empty answer`);
      return out;
    },
  };
}

interface RawUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
}

const usageFrom = (u: RawUsage | undefined): ChatUsage => ({ tokensIn: u?.prompt_tokens ?? 0, tokensOut: u?.completion_tokens ?? 0, costUsd: typeof u?.cost === 'number' ? u.cost : undefined });

/** Read an SSE body: `data: {...}` lines, comments (": ...") skipped, `data: [DONE]` ends it */
export async function readStream(res: Response, onToken: (t: string) => void): Promise<ChatResult> {
  if (!res.body) throw new ProviderError('Empty answer');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let usage: ChatUsage = { tokensIn: 0, tokensOut: 0 };
  const calls: ToolCall[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      const out = parseSseLine(line);
      if (!out) continue;
      if (out.error) throw new ProviderError(out.error);
      if (out.token) {
        text += out.token;
        onToken(out.token);
      }
      if (out.usage) usage = out.usage;
      for (const d of out.toolDeltas ?? []) {
        const c = (calls[d.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (d.id) c.id = d.id;
        if (d.name) c.function.name += d.name;
        if (d.arguments) c.function.arguments += d.arguments;
      }
    }
  }
  return { text, usage, toolCalls: calls.filter((c) => c && c.function.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` })) };
}

/** One SSE line → a token, usage or an error; null for anything else */
interface ToolDelta {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}

export function parseSseLine(line: string): { token?: string; usage?: ChatUsage; error?: string; toolDeltas?: ToolDelta[] } | null {
  if (!line.startsWith('data:')) return null;
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') return null;
  let chunk: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[]; usage?: RawUsage; error?: { message?: string } };
  try {
    chunk = JSON.parse(data);
  } catch {
    return null;
  }
  if (chunk.error) return { error: chunk.error.message ?? 'Provider error' };
  const delta = chunk.choices?.[0]?.delta;
  const token = delta?.content ?? undefined;
  const toolDeltas = delta?.tool_calls?.map((t, i) => ({ index: t.index ?? i, id: t.id, name: t.function?.name, arguments: t.function?.arguments }));
  return { token: token || undefined, usage: chunk.usage ? usageFrom(chunk.usage) : undefined, ...(toolDeltas?.length ? { toolDeltas } : {}) };
}

export interface EmbedResult {
  vectors: number[][];
  usage: ChatUsage;
}

/** Vectors for texts, in the same order (OpenAI-style /embeddings) */
export async function embedTexts(provider: AiProviderDef, model: AiModelDef, inputs: string[], signal: AbortSignal): Promise<EmbedResult> {
  const key = providerKey(provider);
  let res: Response;
  try {
    res = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-title': 'AHEAD ERP' },
      body: JSON.stringify({ model: model.model, input: inputs }),
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new ProviderError(`Could not reach ${provider.key}`);
  }
  if (!res.ok) throw new ProviderError(`${provider.key} answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`, res.status);
  const out = (await res.json()) as { data?: { index?: number; embedding: number[] }[]; usage?: RawUsage; error?: { message?: string } };
  if (out.error || !out.data?.length) throw new ProviderError(out.error?.message ?? 'No vectors came back');
  const vectors = [...out.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding);
  if (vectors.length !== inputs.length) throw new ProviderError('Wrong number of vectors came back');
  return { vectors, usage: usageFrom(out.usage) };
}
