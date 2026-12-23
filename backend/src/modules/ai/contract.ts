import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import type { TenantCtx } from '../../kernel/context';
import type { ModuleKey } from '../../contracts/modules';

// The AI contract: the one file business modules import from the AI engine. It holds types and
// small pure helpers only (no database, no model calls).
//
// The boundary (checked by `npm run ai:check` and a test):
//   - The AI engine (modules/ai) never reads or writes a business table. It touches only its own
//     ai_* and usage_* tables and core ones (tenant, user, member, role, file).
//   - Each business module offers what AI may use in its own `ai.ts`: read tools for Ask AHEAD,
//     records for smart search, and lookups (e.g. a supplier by GSTIN). They run as the person,
//     with their role's scope and row-level security, like the module's own screens.
//   - Anything AI ever saves goes through the module's normal service functions.

export interface Source {
  label: string;
  link: string;
}

export interface ToolResult {
  data: unknown;
  sources: Source[];
}

/** A read-only tool for Ask AHEAD, owned by a business module */
export interface ToolDef<A extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  /** Shown while it runs: "Looking up invoices" */
  status: string;
  description: string;
  /** The tool is offered only while this module is open on the plan */
  module: ModuleKey;
  /** ...and the person's role has this permission (its scope is applied) */
  permission: string;
  args: A;
  /** JSON schema of the arguments, as the model sees it */
  parameters: Record<string, unknown>;
  /** `hideAmounts`: the business hides salary, cost and margin figures from AI (Settings › AI › Privacy) */
  run: (ctx: TenantCtx, args: z.infer<A>, opts: { hideAmounts: boolean }) => Promise<ToolResult>;
}

/** Keeps a tool's argument type while collecting tools of different shapes in one list */
export const tool = <A extends z.ZodTypeAny>(t: ToolDef<A>): ToolDef => t as unknown as ToolDef;

// ── Smart search ──

export type SearchType = 'item' | 'customer' | 'supplier' | 'lead' | 'ticket' | 'task';

export interface SearchTypeInfo {
  permission: string;
  /** Records have an owner: people with "own" scope see only theirs */
  owner?: boolean;
  link: (id: string) => string;
  label: string;
}

/** One record as smart search keeps it (no phone numbers, emails or amounts in `text`) */
export interface SearchDoc {
  type: SearchType;
  id: string;
  label: string;
  sub: string | null;
  ownerId: string | null;
  text: string;
}

/**
 * A business table smart search may index, described by the module that owns it. The AI engine
 * uses the SQL pieces only inside its own queries on ai_embeddings (alias `e`, record alias `r`).
 */
export interface SearchSource {
  types: Partial<Record<SearchType, SearchTypeInfo>>;
  /** The table, e.g. Prisma.sql`items` (needs id and updated_at) */
  table: Prisma.Sql;
  /** The search type of a row `r` */
  typeOf: Prisma.Sql;
  /** Rows `r` worth indexing, e.g. Prisma.sql`r.is_active` */
  where: Prisma.Sql;
  /** True while the record behind embedding `e` still exists and is worth finding */
  alive: Prisma.Sql;
  /** The records to index, by id */
  load: (ids: string[]) => Promise<SearchDoc[]>;
}

// ── Helpers for tools ──

export const DAY = 86_400_000;
export const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const monthStart = () => `${istToday().slice(0, 7)}-01`;
export const rupees = (paise: bigint | number | null | undefined) => `₹${(Number(paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** A moment as an India day, YYYY-MM-DD */
export const day = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10) : null);
export const app = (path: string) => `${env.APP_URL}${path}`;
export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** From/to as India days, inclusive; default this month */
export const range = (a: { from?: string; to?: string }) => {
  const from = a.from ?? monthStart();
  const to = a.to ?? istToday();
  return { from, to, gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(Date.parse(`${to}T00:00:00+05:30`) + DAY) };
};
/** The same, for date-only columns (stored as the day at UTC midnight) */
export const dateOnlyRange = (a: { from?: string; to?: string }) => {
  const r = range(a);
  return { ...r, gte: new Date(`${r.from}T00:00:00Z`), lt: new Date(Date.parse(`${r.to}T00:00:00Z`) + DAY) };
};
export const PERIOD = { from: { type: 'string', description: 'First day, YYYY-MM-DD (default: 1st of this month)' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD (default: today)' } };
export const Period = { from: Day.optional(), to: Day.optional() };
export const limit = (max: number) => z.number().int().min(1).max(max).default(Math.min(10, max));
/** Search text: the parts that have something, joined */
export const clean = (...parts: (string | null | undefined)[]) => parts.filter((p) => p && p.trim()).join(' · ').replace(/\s+/g, ' ').trim();

