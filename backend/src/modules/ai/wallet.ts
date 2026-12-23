import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '../../kernel/db';
import { AppError } from '../../kernel/errors';
import { personLimit } from '../../contracts/ai';

// Credits: reserve before a call, settle after. The wallet row is locked for the reservation, so
// twenty people asking at once can never spend past the business's credits or anyone's cap.
// Every change is also written to the append-only usage_ledger.

const METER = 'ai_credits';
/** Calls running at once for one business */
export const MAX_RUNNING = 5;
/** A reservation not settled in this long is released by the sweeper */
export const STALE_MS = 10 * 60_000;

const asDate = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * This period's credits: the plan's monthly credits plus the extra credits still unused. Extra
 * credits (bought or given in the Console, in total since the start) are spent only once a
 * month's plan credits run out, and never expire: what earlier months took past their plan
 * credits is subtracted. A wallet saved before extra credits existed counts all of it as plan.
 */
export async function allowanceOf(tenantId: string, period: string, monthly: number, extraCredits = 0, client: Pick<PrismaClient, '$queryRaw'> = db()) {
  if (extraCredits <= 0) return { allowance: monthly, base: monthly, extra: 0 };
  const extra = Math.max(0, extraCredits - (await extraUsedBefore(tenantId, period, client)));
  return { allowance: monthly + extra, base: monthly, extra };
}

/** Extra credits used in the periods before this one (what each took past its plan credits) */
export async function extraUsedBefore(tenantId: string, period: string, client: Pick<PrismaClient, '$queryRaw'> = db()) {
  const [row] = await client.$queryRaw<{ over: number }[]>`
    SELECT COALESCE(SUM(GREATEST(0, used - COALESCE(base_allowance, allowance))), 0)::int AS over
      FROM usage_wallets WHERE tenant_id = ${tenantId}::uuid AND meter = ${METER} AND period_start < ${period}::date`;
  return row.over;
}

/** Lock (creating if needed) this period's wallet; the allowance follows the current licence */
async function lockWallet(tenantId: string, period: string, allowance: number, base: number) {
  await db().usageWallet.upsert({
    where: { tenantId_meter_periodStart: { tenantId, meter: METER, periodStart: asDate(period) } },
    create: { tenantId, meter: METER, periodStart: asDate(period), allowance, baseAllowance: base },
    update: { allowance, baseAllowance: base },
  });
  const [w] = await db().$queryRaw<{ allowance: number; used: number; reserved: number }[]>`
    SELECT allowance, used, reserved FROM usage_wallets WHERE tenant_id = ${tenantId}::uuid AND meter = ${METER} AND period_start = ${period}::date FOR UPDATE`;
  return w;
}

export interface ReserveInput {
  tenantId: string;
  userId: string;
  roleId: string;
  period: string;
  /** The plan's credits a month */
  allowance: number;
  /** Extra credits from the licence, in total since the start */
  extraCredits?: number;
  personCapPct: number;
  credits: number;
  feature: string;
  profile: string;
  quality: string;
  promptVersion: string;
  /** Safety notes known before the call (guard.ts) */
  flags?: string[];
}

/** Spent plus held, for one person or one role, this period */
async function spent(tenantId: string, period: string, where: { userId?: string; roleId?: string }) {
  const [row] = await db().$queryRaw<{ total: number }[]>`
    SELECT COALESCE(SUM(CASE WHEN status = 'running' THEN credits_reserved ELSE credits END), 0)::int AS total
      FROM ai_requests WHERE tenant_id = ${tenantId}::uuid AND period_start = ${period}::date
       AND (${where.userId ?? null}::uuid IS NULL OR user_id = ${where.userId ?? null}::uuid)
       AND (${where.roleId ?? null}::uuid IS NULL OR role_id = ${where.roleId ?? null}::uuid)`;
  return row.total;
}

/**
 * The monthly cap that applies to this person: their own rule, else their role's, else the default
 * share. Owner and Admin have no default share (only a rule the owner set limits them).
 */
export async function personCap(tenantId: string, userId: string, roleId: string, allowance: number, personCapPct: number) {
  const rules = await db().aiQuotaRule.findMany({ where: { tenantId, OR: [{ userId }, { roleId }] } });
  const own = rules.find((r) => r.userId === userId);
  const role = rules.find((r) => r.roleId === roleId);
  const roleKey = (await db().role.findUnique({ where: { id: roleId }, select: { key: true, tenantId: true } }));
  const manager = !!roleKey && roleKey.tenantId === null && (roleKey.key === 'owner' || roleKey.key === 'admin');
  return {
    person: personLimit({ own: own?.monthlyCap, role: role?.perPerson ? role.monthlyCap : null, manager }, allowance, personCapPct) ?? allowance,
    roleTotal: role && !role.perPerson ? role.monthlyCap : null,
  };
}

/** Hold credits for one call and open its ai_requests row. Run inside the business's transaction. */
export async function reserve(r: ReserveInput) {
  const a = await allowanceOf(r.tenantId, r.period, r.allowance, r.extraCredits);
  const w = await lockWallet(r.tenantId, r.period, a.allowance, a.base);
  const running = await db().aiRequest.count({ where: { tenantId: r.tenantId, status: 'running', createdAt: { gt: new Date(Date.now() - STALE_MS) } } });
  if (running >= MAX_RUNNING) throw new AppError('RATE_LIMITED', 'AI is busy with other requests from your business. Try again in a few seconds.');
  const left = w.allowance - w.used - w.reserved;
  if (r.credits > left) throw new AppError('LIMIT_REACHED', left <= 0 ? 'This month’s AI credits are used up.' : `This needs up to ${r.credits} AI credits and ${left} are left this month.`, { meter: METER, left });
  const caps = await personCap(r.tenantId, r.userId, r.roleId, w.allowance, r.personCapPct);
  const mine = await spent(r.tenantId, r.period, { userId: r.userId });
  if (mine + r.credits > caps.person) throw new AppError('LIMIT_REACHED', 'You have used your share of this month’s AI credits. Ask your owner for more.', { meter: METER, scope: 'person' });
  if (caps.roleTotal !== null && (await spent(r.tenantId, r.period, { roleId: r.roleId })) + r.credits > caps.roleTotal) throw new AppError('LIMIT_REACHED', 'Your role has used its AI credits for this month. Ask your owner for more.', { meter: METER, scope: 'role' });

  const req = await db().aiRequest.create({
    data: { tenantId: r.tenantId, userId: r.userId, roleId: r.roleId, feature: r.feature, profile: r.profile, quality: r.quality, promptVersion: r.promptVersion, traceId: randomUUID(), periodStart: asDate(r.period), creditsReserved: r.credits, flags: r.flags ?? [] },
    select: { id: true, traceId: true },
  });
  await db().usageLedger.create({ data: { tenantId: r.tenantId, meter: METER, periodStart: asDate(r.period), kind: 'reserve', amount: r.credits, userId: r.userId, requestId: req.id } });
  await db().usageWallet.update({ where: { tenantId_meter_periodStart: { tenantId: r.tenantId, meter: METER, periodStart: asDate(r.period) } }, data: { reserved: { increment: r.credits } } });
  return req;
}

export interface SettleInput {
  status: 'ok' | 'failed' | 'cancelled';
  credits: number;
  modelKey?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  ms?: number;
  firstTokenMs?: number | null;
  attempts?: number;
  error?: string | null;
}

/** Charge what the call really used (never more than was held) and release the rest */
export async function settle(requestId: string, s: SettleInput) {
  const req = await db().aiRequest.findUnique({ where: { id: requestId } });
  if (!req || req.status !== 'running') return req; // settled already (the sweeper got there first)
  const period = req.periodStart.toISOString().slice(0, 10);
  const held = await db().usageWallet.findUniqueOrThrow({ where: { tenantId_meter_periodStart: { tenantId: req.tenantId, meter: METER, periodStart: req.periodStart } } });
  const w = await lockWallet(req.tenantId, period, held.allowance, held.baseAllowance ?? held.allowance);
  const charge = Math.max(0, Math.min(s.credits, req.creditsReserved));
  const release = req.creditsReserved - charge;
  const ledger: Prisma.UsageLedgerCreateManyInput[] = [];
  if (charge) ledger.push({ tenantId: req.tenantId, meter: METER, periodStart: req.periodStart, kind: 'settle', amount: charge, userId: req.userId, requestId });
  if (release) ledger.push({ tenantId: req.tenantId, meter: METER, periodStart: req.periodStart, kind: 'release', amount: release, userId: req.userId, requestId });
  if (ledger.length) await db().usageLedger.createMany({ data: ledger });
  await db().usageWallet.update({
    where: { tenantId_meter_periodStart: { tenantId: req.tenantId, meter: METER, periodStart: req.periodStart } },
    data: { reserved: Math.max(0, w.reserved - req.creditsReserved), used: w.used + charge },
  });
  return db().aiRequest.update({
    where: { id: requestId },
    data: {
      status: s.status,
      credits: charge,
      modelKey: s.modelKey ?? null,
      tokensIn: s.tokensIn ?? 0,
      tokensOut: s.tokensOut ?? 0,
      costUsd: s.costUsd ?? 0,
      ms: s.ms,
      firstTokenMs: s.firstTokenMs ?? null,
      attempts: s.attempts ?? 0,
      error: s.error?.slice(0, 500) ?? null,
      finishedAt: new Date(),
    },
  });
}

/** This period's numbers for the business and for one person */
export async function walletSummary(tenantId: string, userId: string, roleId: string, period: string, monthly: number, personCapPct: number, extraCredits = 0) {
  const { allowance, base, extra } = await allowanceOf(tenantId, period, monthly, extraCredits);
  const w = await db().usageWallet.findUnique({ where: { tenantId_meter_periodStart: { tenantId, meter: METER, periodStart: asDate(period) } } });
  const used = w?.used ?? 0;
  const reserved = w?.reserved ?? 0;
  const caps = await personCap(tenantId, userId, roleId, allowance, personCapPct);
  const left = Math.max(0, allowance - used - reserved);
  const planLeft = Math.max(0, base - used - reserved);
  return {
    period,
    allowance,
    used,
    reserved,
    left,
    /** The plan's credits this month, and the extra credits on top (left = plan left + extra left) */
    plan: { allowance: base, left: planLeft },
    extra: { available: extra, left: left - planLeft },
    mine: { used: await spent(tenantId, period, { userId }), cap: caps.person },
  };
}
