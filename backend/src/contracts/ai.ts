// AI contract shared by the Console (which signs the routing config and the licence ai block) and
// the ERP (which runs every call). Features ask for a task profile, never a model: the Console
// decides which models answer each profile at each quality level. See the AI & Automation design.

export const AI_FEATURES = ['assistant', 'capture', 'search', 'voice', 'insights', 'drafting'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
/** Features that are not one of the six (the owner's "Test AI" button) */
export type AiCaller = AiFeature | 'test';

/** free = free models only (Free plan, development); the rest are paid models */
/**
 * Two levels: the Free plan answers with free models, every paid plan with the paid set
 * ("economy"). Routing versions saved before 19 Dec 2026 may also hold "balanced" and "best";
 * nothing reads them.
 */
export const AI_QUALITIES = ['free', 'economy'] as const;
export type AiQuality = (typeof AI_QUALITIES)[number];

export const AI_PROFILES = ['chat.fast', 'chat.smart', 'extract.document', 'embed.default', 'stt.default', 'tts.default', 'rerank.default'] as const;
export type AiProfile = (typeof AI_PROFILES)[number];

export const AI_MODEL_KINDS = ['llm', 'embedding', 'stt', 'tts', 'vision', 'rerank'] as const;

/** One credit is worth this much to the customer (₹) */
export const CREDIT_INR = 0.1;

const KEY_RE = /^[a-z0-9][a-z0-9._:/-]{1,120}$/i;
/** An environment variable that holds a key; never the key itself */
const KEY_REF_RE = /^(?!TEXTBEE)[A-Z][A-Z0-9_]{2,60}_API_KEY$/;

export interface AiProviderDef {
  key: string;
  adapter: 'openai_compatible';
  baseUrl: string;
  /** Name of the environment variable on the ERP server that holds the key */
  keyRef: string;
}

export interface AiModelDef {
  /** Our name for it, e.g. "or/gpt-oss-120b" */
  key: string;
  provider: string;
  /** The provider's own model id */
  model: string;
  kind: (typeof AI_MODEL_KINDS)[number];
  tools: boolean;
  vision: boolean;
  /** Takes spoken audio in (speech to text) */
  audio?: boolean;
  contextTokens: number;
  maxOutput: number;
  /** US$ per 1M tokens */
  costIn: number;
  costOut: number;
  /** AHEAD's markup on cost when turning it into credits (1–10) */
  markup: number;
  free: boolean;
  /** The provider may keep or train on prompts (some free models) */
  mayTrain: boolean;
  dataRegion: 'global' | 'in';
  active: boolean;
  /** Embedding models: how many numbers each vector has */
  dims?: number;
}

export type AiProfileDef = Record<AiQuality, string[]>;

export interface AiRoutingConfig {
  typ: 'ahead-ai-routing';
  v: 1;
  /** Higher replaces lower; an older config is ignored */
  version: number;
  usdToInr: number;
  providers: AiProviderDef[];
  models: AiModelDef[];
  profiles: Partial<Record<AiProfile, AiProfileDef>>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/**
 * Shape and sense check of a routing config (dependency-free, so the Console and the ERP share
 * it): every field present, every profile names known models, free models only under Free.
 */
export function routingError(c: unknown): string | null {
  if (!isObj(c)) return 'Not a routing config';
  if (c.typ !== 'ahead-ai-routing' || c.v !== 1) return 'Not an AHEAD AI routing config';
  if (!num(c.version, 0) || !Number.isInteger(c.version)) return 'version must be a whole number';
  if (!num(c.usdToInr, 1, 1000)) return 'usdToInr must be between 1 and 1000';
  if (!Array.isArray(c.providers) || !c.providers.length || c.providers.length > 20) return 'Add 1 to 20 providers';
  const providers = new Set<string>();
  for (const p of c.providers as unknown[]) {
    if (!isObj(p) || typeof p.key !== 'string' || !KEY_RE.test(p.key)) return 'A provider has a bad key';
    if (p.adapter !== 'openai_compatible') return `Provider ${p.key}: unknown adapter`;
    if (typeof p.baseUrl !== 'string' || !/^https:\/\/[^\s]+$/.test(p.baseUrl)) return `Provider ${p.key}: base URL must start with https://`;
    if (typeof p.keyRef !== 'string' || !KEY_REF_RE.test(p.keyRef)) return `Provider ${p.key}: key reference must be an environment variable name ending in _API_KEY`;
    if (providers.has(p.key)) return `Provider ${p.key} is listed twice`;
    providers.add(p.key);
  }
  if (!Array.isArray(c.models) || !c.models.length || c.models.length > 200) return 'Add 1 to 200 models';
  const models = new Map<string, AiModelDef>();
  for (const m of c.models as unknown[]) {
    if (!isObj(m) || typeof m.key !== 'string' || !KEY_RE.test(m.key)) return 'A model has a bad key';
    const k = m.key;
    if (typeof m.provider !== 'string' || !providers.has(m.provider)) return `Model ${k} uses an unknown provider`;
    if (typeof m.model !== 'string' || !m.model || m.model.length > 160) return `Model ${k}: provider model id is missing`;
    if (!(AI_MODEL_KINDS as readonly unknown[]).includes(m.kind)) return `Model ${k}: unknown kind`;
    for (const f of ['tools', 'vision', 'free', 'mayTrain', 'active'] as const) if (typeof m[f] !== 'boolean') return `Model ${k}: ${f} must be yes or no`;
    if (!num(m.contextTokens, 1) || !num(m.maxOutput, 1)) return `Model ${k}: token limits must be positive`;
    if (!num(m.costIn, 0) || !num(m.costOut, 0)) return `Model ${k}: costs must be 0 or more`;
    if (!num(m.markup, 1, 10)) return `Model ${k}: markup must be between 1 and 10`;
    if (m.dataRegion !== 'global' && m.dataRegion !== 'in') return `Model ${k}: data region must be global or in`;
    if (models.has(k)) return `Model ${k} is listed twice`;
    models.set(k, m as unknown as AiModelDef);
  }
  if (!isObj(c.profiles)) return 'profiles is missing';
  for (const [profile, levels] of Object.entries(c.profiles)) {
    if (!(AI_PROFILES as readonly string[]).includes(profile)) return `Unknown profile ${profile}`;
    if (!isObj(levels)) return `Profile ${profile} is not a list of levels`;
    for (const level of AI_QUALITIES) {
      const keys = levels[level];
      if (!Array.isArray(keys) || keys.length > 8) return `Profile ${profile} needs a list (up to 8) for ${level}`;
      for (const key of keys) {
        const m = typeof key === 'string' ? models.get(key) : undefined;
        if (!m) return `${profile} (${level}) names an unknown model ${String(key)}`;
        if (level === 'free' && !m.free) return `${profile} lists the paid model ${key} under free`;
        if (level !== 'free' && m.free) return `${profile} lists the free model ${key} under ${level}`;
      }
    }
  }
  return null;
}

/** What a plan allows, carried in the licence (`ai`). Older licences have only limits.aiCredits. */
export interface LicenceAi {
  creditsPerMonth: number;
  /** Every feature since 19 Dec 2026: credits are the only limit */
  features: AiFeature[];
  /** One level: ["free"] on the Free plan, ["economy"] on a paid one */
  qualities: AiQuality[];
  /** Always false: a business's own AI key is not offered */
  byok: boolean;
  /**
   * AI credits bought or given on top of the plan, in total since the business started. They are
   * used after the month's plan credits and never expire; the ERP subtracts what it has used.
   */
  extraCredits?: number;
}

/** The level a plan's businesses use */
export const planQuality = (isFree: boolean): AiQuality => (isFree ? 'free' : 'economy');

/** The AI block of a licence: the plan's monthly credits, every feature, one level, extra credits */
export function licenceAi(creditsPerMonth: number, isFree: boolean, extraCredits = 0): LicenceAi {
  return { creditsPerMonth, features: [...AI_FEATURES], qualities: [planQuality(isFree)], byok: false, extraCredits };
}

/**
 * The jobs the Console shows on its Models page. A job sets the same models for each of its
 * profiles (Chat writes both chat profiles), so people pick models per job, not per profile.
 */
export const AI_JOBS: readonly { key: string; label: string; hint: string; profiles: readonly AiProfile[] }[] = [
  { key: 'chat', label: 'Chat', hint: 'Ask AHEAD, writing help, morning summary', profiles: ['chat.fast', 'chat.smart'] },
  { key: 'read', label: 'Read a bill', hint: 'Bill capture from a photo or PDF', profiles: ['extract.document'] },
  { key: 'search', label: 'Search', hint: 'Smart search index', profiles: ['embed.default'] },
  { key: 'voice', label: 'Voice', hint: 'Speech to text', profiles: ['stt.default'] },
];

/**
 * Credits for one call: ₹ cost × markup ÷ ₹ per credit, rounded up, at least 1. A free model still
 * costs 1 credit, so caps and fair use hold whatever model answers.
 */
export function creditsFor(costUsd: number, usdToInr: number, markup: number): number {
  const credits = Math.ceil((costUsd * usdToInr * markup) / CREDIT_INR - 1e-9);
  return Math.max(1, credits);
}

/** US$ cost of a call from token counts and the model's prices */
export const costOf = (m: Pick<AiModelDef, 'costIn' | 'costOut'>, tokensIn: number, tokensOut: number) => (tokensIn * m.costIn + tokensOut * m.costOut) / 1e6;

/**
 * What a typical question and a typical bill photo cost a model in tokens. Used for the price
 * hints on the Console's Models page and the plan calculator; real calls are charged as used.
 */
export const TYPICAL_CALLS = {
  question: { profile: 'chat.fast', tokensIn: 6000, tokensOut: 600 },
  bill: { profile: 'extract.document', tokensIn: 5500, tokensOut: 800 },
} as const satisfies Record<string, { profile: AiProfile; tokensIn: number; tokensOut: number }>;
export type TypicalCall = keyof typeof TYPICAL_CALLS;

/** Credits charged, and what AHEAD pays (₹), for one typical call on one model */
export function typicalCost(m: AiModelDef, call: TypicalCall, usdToInr: number) {
  const t = TYPICAL_CALLS[call];
  const usd = m.free ? 0 : costOf(m, t.tokensIn, t.tokensOut);
  return { credits: creditsFor(usd, usdToInr, m.markup), costInr: usd * usdToInr };
}

/** The same for the model that answers first at a level; null when no active model does that job */
export function typicalAt(cfg: AiRoutingConfig, quality: AiQuality, call: TypicalCall) {
  const keys = cfg.profiles[TYPICAL_CALLS[call].profile]?.[quality] ?? [];
  const m = keys.map((k) => cfg.models.find((x) => x.key === k)).find((x) => x?.active);
  return m ? { model: m.key, ...typicalCost(m, call, cfg.usdToInr) } : null;
}

/**
 * How many credits one person may use in a month: their own limit, else their role's limit for each
 * person, else no limit for owner and admins (null), else everyone's share. The wallet enforces
 * this and Settings › AI shows it, so both always agree.
 */
export function personLimit(p: { own?: number | null; role?: number | null; manager: boolean }, allowance: number, sharePct: number): number | null {
  if (p.own != null) return p.own;
  if (p.role != null) return p.role;
  return p.manager ? null : Math.floor((allowance * sharePct) / 100);
}

/** The answer to the Console's "Test" on a model: each thing the model should do, tried once */
export interface AiModelTest {
  ok: boolean;
  /** One plain sentence: what worked, or what to do */
  message: string;
  checks: { key: 'answer' | 'lookup' | 'picture' | 'recording' | 'search'; ok: boolean; note: string }[];
  ms: number;
  costUsd: number;
  at: string;
}

/**
 * The first day of the current credit period. With a billing day (from the licence's period end)
 * the period runs from that day each month; without one it is the calendar month. Dates are
 * the business's own day in India (YYYY-MM-DD).
 */
export function periodStart(today: string, anchorDay?: number | null): string {
  const [y, m, d] = today.split('-').map(Number);
  if (!anchorDay) return `${today.slice(0, 7)}-01`;
  const daysIn = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const dayThis = Math.min(anchorDay, daysIn(y, m));
  if (d >= dayThis) return `${today.slice(0, 7)}-${String(dayThis).padStart(2, '0')}`;
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, '0')}-${String(Math.min(anchorDay, daysIn(py, pm))).padStart(2, '0')}`;
}

/** The day the period after `period` starts (the next credit reset) */
export function nextPeriodStart(period: string, anchorDay?: number | null): string {
  const [y, m] = period.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const days = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(anchorDay || 1, days)).padStart(2, '0')}`;
}

/**
 * Built-in routing used until the Console sends one (development, a new installation):
 * OpenRouter, free models for the Free level, cheap paid models above. Prices as listed on
 * OpenRouter on 1 Dec 2026 (gemini-3.5-flash-lite: 21 Dec 2026).
 */
export const DEFAULT_ROUTING: AiRoutingConfig = {
  typ: 'ahead-ai-routing',
  v: 1,
  version: 1,
  usdToInr: 88,
  providers: [{ key: 'openrouter', adapter: 'openai_compatible', baseUrl: 'https://openrouter.ai/api/v1', keyRef: 'OPENROUTER_API_KEY' }],
  models: [
    { key: 'or/gemma-4-31b-free', provider: 'openrouter', model: 'google/gemma-4-31b-it:free', kind: 'llm', tools: true, vision: true, contextTokens: 262_144, maxOutput: 8192, costIn: 0, costOut: 0, markup: 2, free: true, mayTrain: true, dataRegion: 'global', active: true },
    { key: 'or/nemotron-lightning-free', provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free', kind: 'llm', tools: true, vision: false, contextTokens: 1_000_000, maxOutput: 8192, costIn: 0, costOut: 0, markup: 2, free: true, mayTrain: true, dataRegion: 'global', active: true },
    { key: 'or/gpt-oss-120b', provider: 'openrouter', model: 'openai/gpt-oss-120b', kind: 'llm', tools: true, vision: false, contextTokens: 131_072, maxOutput: 8192, costIn: 0.05, costOut: 0.25, markup: 2, free: false, mayTrain: false, dataRegion: 'global', active: true },
    { key: 'or/deepseek-flash', provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017', kind: 'llm', tools: true, vision: false, contextTokens: 1_048_576, maxOutput: 8192, costIn: 0.02, costOut: 0.2, markup: 2, free: false, mayTrain: false, dataRegion: 'global', active: true },
    { key: 'or/gemini-2.5-flash-lite', provider: 'openrouter', model: 'google/gemini-2.5-flash-lite', kind: 'vision', tools: true, vision: true, audio: true, contextTokens: 1_048_576, maxOutput: 8192, costIn: 0.1, costOut: 0.4, markup: 2, free: false, mayTrain: false, dataRegion: 'global', active: true },
    { key: 'or/gemini-3.5-flash-lite', provider: 'openrouter', model: 'google/gemini-3.5-flash-lite', kind: 'llm', tools: true, vision: true, audio: true, contextTokens: 1_048_576, maxOutput: 8192, costIn: 0.3, costOut: 2.5, markup: 2, free: false, mayTrain: false, dataRegion: 'global', active: true },
    { key: 'or/bge-m3', provider: 'openrouter', model: 'baai/bge-m3', kind: 'embedding', tools: false, vision: false, contextTokens: 8192, maxOutput: 1, costIn: 0.01, costOut: 0, markup: 2, free: false, mayTrain: false, dataRegion: 'global', active: true, dims: 1024 },
    { key: 'or/claude-haiku-4.5', provider: 'openrouter', model: 'anthropic/claude-haiku-4.5', kind: 'llm', tools: true, vision: true, contextTokens: 200_000, maxOutput: 8192, costIn: 1, costOut: 5, markup: 2, free: false, mayTrain: false, dataRegion: 'global', active: true },
  ],
  profiles: {
    'chat.fast': { free: ['or/nemotron-lightning-free', 'or/gemma-4-31b-free'], economy: ['or/gpt-oss-120b', 'or/deepseek-flash'] },
    'chat.smart': { free: ['or/gemma-4-31b-free', 'or/nemotron-lightning-free'], economy: ['or/gpt-oss-120b', 'or/deepseek-flash'] },
    // One embedding model for every level: vectors from two models can't be compared (D-AI5)
    'embed.default': { free: [], economy: ['or/bge-m3'] },
    // Speech to text: models that take audio in; none of the free ones do
    'stt.default': { free: [], economy: ['or/gemini-2.5-flash-lite'] },
    'extract.document': { free: ['or/gemma-4-31b-free'], economy: ['or/gemini-2.5-flash-lite', 'or/gemini-3.5-flash-lite'] },
  },
};
