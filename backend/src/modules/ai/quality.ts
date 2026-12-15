import { Prisma } from '@prisma/client';
import { currentCtx, db, prisma } from '../../kernel/db';
import { billTotals } from '../purchase/ai';

// AI quality report (AI plan, phase A; the doc's "monitor answer accuracy, user feedback, response
// time, cost per request, model failures and prompt injection attempts"). Counts only, never any
// text. Used by the Console's hourly usage report (one business) and by `npm run ai:quality`
// (one business or the whole installation). Runs as the platform, so it must be given its scope.

export interface FeatureQuality {
  feature: string;
  calls: number;
  failed: number;
  /** Failed calls as a percent of all calls */
  failedPct: number;
  /** Average and slow (95th percentile) time of calls that worked, in milliseconds */
  avgMs: number;
  p95Ms: number;
  costUsd: number;
  costPerCallUsd: number;
  creditsPerCall: number;
  /** Calls with a safety flag */
  flagged: number;
}

export interface AiQuality {
  from: string;
  to: string;
  features: FeatureQuality[];
  /** Ask AHEAD answers: how many had every number checked against the records, and the thumbs */
  answers: { total: number; verified: number; verifiedPct: number; up: number; down: number; downPct: number };
  /** Bill capture: bills read, saved as bills, and saved with the total the AI read (within ₹2) */
  captures: { read: number; failed: number; saved: number; totalRight: number; totalRightPct: number };
  flags: { injection_question: number; injection_data: number; prompt_leak: number };
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const usd = (n: number) => Math.round(n * 1e6) / 1e6;

/** Quality of AI over the last `days` days, for the given businesses or (null) all of them */
export async function aiQuality(tenantIds: string[] | null, days = 30, now = new Date()): Promise<AiQuality> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const scope = (col: string) => (tenantIds ? Prisma.sql`${Prisma.raw(col)} = ANY(${tenantIds}::uuid[])` : Prisma.sql`TRUE`);
  // Inside a transaction (a test) read through it; otherwise as the platform
  const client = currentCtx() ? db() : prisma;

  const [features, flags, answers, captures, savedCaptures] = await Promise.all([
    client.$queryRaw<{ feature: string; calls: number; failed: number; avg_ms: number; p95_ms: number; cost_usd: number; credits: number; flagged: number }[]>`
      SELECT feature,
             count(*)::int AS calls,
             count(*) FILTER (WHERE status = 'failed')::int AS failed,
             coalesce(avg(ms) FILTER (WHERE status = 'ok'), 0)::int AS avg_ms,
             coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY ms) FILTER (WHERE status = 'ok'), 0)::int AS p95_ms,
             coalesce(sum(cost_usd), 0)::float8 AS cost_usd,
             coalesce(sum(credits), 0)::int AS credits,
             count(*) FILTER (WHERE flags <> '{}'::text[])::int AS flagged
      FROM ai_requests
      WHERE ${scope('tenant_id')} AND created_at >= ${since} AND created_at < ${now} AND status <> 'running'
      GROUP BY feature
      ORDER BY count(*) DESC`,
    client.$queryRaw<{ flag: string; n: number }[]>`
      SELECT f AS flag, count(*)::int AS n
      FROM ai_requests, unnest(flags) AS f
      WHERE ${scope('tenant_id')} AND created_at >= ${since} AND created_at < ${now}
      GROUP BY f`,
    client.$queryRaw<{ total: number; verified: number; up: number; down: number }[]>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE verified)::int AS verified,
             count(*) FILTER (WHERE feedback = 'up')::int AS up,
             count(*) FILTER (WHERE feedback = 'down')::int AS down
      FROM ai_messages
      WHERE ${scope('tenant_id')} AND role = 'assistant' AND created_at >= ${since} AND created_at < ${now}`,
    client.$queryRaw<{ read: number; failed: number }[]>`
      SELECT count(*) FILTER (WHERE status <> 'failed')::int AS read,
             count(*) FILTER (WHERE status = 'failed')::int AS failed
      FROM ai_captures
      WHERE ${scope('tenant_id')} AND created_at >= ${since} AND created_at < ${now}`,
    client.$queryRaw<{ bill_id: string; total: string | null }[]>`
      SELECT bill_id, extracted->>'total' AS total
      FROM ai_captures
      WHERE ${scope('tenant_id')} AND bill_id IS NOT NULL AND created_at >= ${since} AND created_at < ${now}`,
  ]);

  const a = answers[0] ?? { total: 0, verified: 0, up: 0, down: 0 };
  // Saved bills come from the Purchase module; a bill the AI read right has the same total (±₹2)
  const totals = await billTotals(client, savedCaptures.map((r) => r.bill_id));
  const saved = savedCaptures.filter((r) => totals.has(r.bill_id));
  const right = saved.filter((r) => r.total !== null && /^-?\d+(\.\d+)?$/.test(r.total) && Math.abs(Number(totals.get(r.bill_id)) - Math.round(Number(r.total) * 100)) <= 200);
  const c = { ...(captures[0] ?? { read: 0, failed: 0 }), saved: saved.length, total_right: right.length };
  const flagCount = (k: string) => flags.find((f) => f.flag === k)?.n ?? 0;
  return {
    from: since.toISOString(),
    to: now.toISOString(),
    features: features.map((f) => ({
      feature: f.feature,
      calls: f.calls,
      failed: f.failed,
      failedPct: pct(f.failed, f.calls),
      avgMs: f.avg_ms,
      p95Ms: f.p95_ms,
      costUsd: usd(f.cost_usd),
      costPerCallUsd: usd(f.calls ? f.cost_usd / f.calls : 0),
      creditsPerCall: f.calls ? Math.round((f.credits / f.calls) * 10) / 10 : 0,
      flagged: f.flagged,
    })),
    answers: { total: a.total, verified: a.verified, verifiedPct: pct(a.verified, a.total), up: a.up, down: a.down, downPct: pct(a.down, a.up + a.down) },
    captures: { read: c.read, failed: c.failed, saved: c.saved, totalRight: c.total_right, totalRightPct: pct(c.total_right, c.saved) },
    flags: { injection_question: flagCount('injection_question'), injection_data: flagCount('injection_data'), prompt_leak: flagCount('prompt_leak') },
  };
}

/** True when nothing AI happened in the window (the Console report leaves it out) */
export const isEmpty = (q: AiQuality) => !q.features.length && !q.answers.total && !q.captures.read && !q.captures.failed;
