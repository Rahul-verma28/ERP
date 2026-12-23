// Demo data for Settings › AI: this month's AI use by the team, spread over the features, with one
// person at their limit and one close to it. Counts only, as in real use: no questions are made up.
// Usage: npx tsx prisma/demo-ai-usage.ts <tenantId> [<tenantId> …]
// Safe to run again: it removes the demo calls it made before (prompt version "demo@1") first.
import { randomUUID } from 'node:crypto';
import { prisma, db, withPlatform } from '../src/kernel/db';
import { allowanceOf } from '../src/modules/ai/wallet';
import { currentPeriod, planAi } from '../src/modules/ai/settings';

const METER = 'ai_credits';
const TAG = 'demo@1';
/** The same "random" numbers on every run */
const roll = (key: string, mod: number) => { let h = 7; for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % mod; };
const FEATURES = [
  { feature: 'assistant', profile: 'chat.fast', model: 'or/gpt-oss-120b', credits: [1, 2, 3], weight: 5, tokens: [5200, 420] },
  { feature: 'capture', profile: 'extract.document', model: 'or/gemini-2.5-flash-lite', credits: [2, 3], weight: 3, tokens: [5500, 800] },
  { feature: 'drafting', profile: 'chat.fast', model: 'or/gpt-oss-120b', credits: [1], weight: 2, tokens: [900, 220] },
  { feature: 'voice', profile: 'stt.default', model: 'or/gemini-2.5-flash-lite', credits: [1], weight: 1, tokens: [700, 60] },
  { feature: 'search', profile: 'embed.default', model: 'or/bge-m3', credits: [0], weight: 2, tokens: [12, 0] },
] as const;
const BAG = FEATURES.flatMap((f) => Array.from({ length: f.weight }, () => f));

async function seed(tenantId: string) {
  await withPlatform(async () => {
    const t = await db().tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
    const plan = await planAi(tenantId);
    const period = currentPeriod(plan.anchorDay);
    const periodStart = new Date(`${period}T00:00:00Z`);
    const members = await db().tenantMember.findMany({ where: { tenantId, status: 'active' }, select: { userId: true, roleId: true, user: { select: { name: true } } }, orderBy: { createdAt: 'asc' } });

    // Take the last run's calls back out of the wallet
    const old = await db().aiRequest.findMany({ where: { tenantId, promptVersion: TAG }, select: { id: true } });
    await db().usageLedger.deleteMany({ where: { tenantId, requestId: { in: old.map((r) => r.id) } } });
    await db().aiRequest.deleteMany({ where: { tenantId, promptVersion: TAG } });

    // How much each person used: a busy owner, a few regulars, the rest a little
    const plannedUse = [180, 128, 100, 64, 41, 27, 12, 0];
    const calls = [];
    for (const [i, m] of members.entries()) {
      let left = plannedUse[i] ?? roll(m.userId, 9);
      for (let n = 0; left > 0; n++) {
        const f = BAG[roll(`${m.userId}${n}`, BAG.length)];
        const credits = Math.min(left, f.credits[roll(`${n}${m.userId}`, f.credits.length)]);
        left -= credits;
        const span = Math.max(3_600_000, Date.now() - periodStart.getTime());
        const at = new Date(periodStart.getTime() + (roll(`${n}:${m.userId}`, 10_000) / 10_000) * span);
        calls.push({ id: randomUUID(), tenantId, userId: m.userId, roleId: m.roleId, feature: f.feature, profile: f.profile, quality: 'economy', modelKey: f.model, promptVersion: TAG, traceId: randomUUID(), status: 'ok', periodStart, tokensIn: f.tokens[0], tokensOut: f.tokens[1], creditsReserved: credits, credits, costUsd: credits * 0.0002, ms: 900 + roll(`${m.userId}ms${n}`, 2600), attempts: 1, createdAt: at, finishedAt: at });
      }
    }
    await db().aiRequest.createMany({ data: calls });
    await db().usageLedger.createMany({ data: calls.filter((c) => c.credits).map((c) => ({ tenantId, meter: METER, periodStart, kind: 'settle' as const, amount: c.credits, userId: c.userId, requestId: c.id })) });

    // Two people with their own limit: one close to it, one at it
    for (const [i, cap] of [[1, 150], [2, 100]] as const) {
      const m = members[i];
      if (!m) continue;
      await db().aiQuotaRule.deleteMany({ where: { tenantId, userId: m.userId } });
      await db().aiQuotaRule.create({ data: { tenantId, userId: m.userId, monthlyCap: cap } });
    }

    const [{ used }] = await db().$queryRaw<{ used: number }[]>`SELECT COALESCE(SUM(credits), 0)::int AS used FROM ai_requests WHERE tenant_id = ${tenantId}::uuid AND period_start = ${period}::date AND status <> 'running'`;
    const a = await allowanceOf(tenantId, period, plan.creditsPerMonth, plan.extraCredits);
    await db().usageWallet.upsert({
      where: { tenantId_meter_periodStart: { tenantId, meter: METER, periodStart } },
      create: { tenantId, meter: METER, periodStart, allowance: a.allowance, baseAllowance: a.base, used },
      update: { used },
    });
    console.log(`${t.name}: ${calls.length} calls by ${members.length} people, ${used} of ${a.allowance} credits used`);
  }, { kind: 'platform' }, { timeoutMs: 120_000 });
}

async function main() {
  const ids = process.argv.slice(2);
  if (!ids.length) throw new Error('Give one or more business ids.');
  for (const id of ids) await seed(id);
  await prisma.$disconnect();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
