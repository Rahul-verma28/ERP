import { prisma } from '../../kernel/db';
import { nextPeriodStart } from '../../contracts/ai';
import { planAi, currentPeriod } from './settings';
import { extraUsedBefore } from './wallet';
import { aiQuality, isEmpty, type AiQuality } from './quality';

// AI use per business for the Console's daily report: counts and cost only, never any text,
// with the last 30 days' quality (failures, speed, verified answers, thumbs, safety flags).

export interface AiUsageReport {
  period: string;
  /** The day the plan's credits start again */
  resetsOn?: string;
  /** The plan's credits this month */
  allowance?: number;
  /** Extra credits used so far, in total (the Console knows how many were given) */
  extraUsed?: number;
  credits: number;
  requests: number;
  failed: number;
  costUsd: number;
  byModel: { model: string; credits: number; requests: number; costUsd: number; tokensIn: number; tokensOut: number }[];
  quality?: AiQuality;
}

/** This credit period's AI use for each business that used AI in it */
export async function aiUsageReports(tenantIds: string[]): Promise<Map<string, AiUsageReport>> {
  const out = new Map<string, AiUsageReport>();
  const used = await prisma.aiRequest.groupBy({ by: ['tenantId'], where: { tenantId: { in: tenantIds }, createdAt: { gt: new Date(Date.now() - 32 * 86_400_000) } }, _count: true });
  for (const { tenantId } of used) {
    const plan = await planAi(tenantId);
    const period = currentPeriod(plan.anchorDay);
    const rows = await prisma.aiRequest.groupBy({
      by: ['modelKey', 'status'],
      where: { tenantId, periodStart: new Date(`${period}T00:00:00Z`) },
      _sum: { credits: true, costUsd: true, tokensIn: true, tokensOut: true },
      _count: true,
    });
    if (!rows.length) continue;
    const byModel = new Map<string, { model: string; credits: number; requests: number; costUsd: number; tokensIn: number; tokensOut: number }>();
    let failed = 0;
    for (const r of rows) {
      if (r.status === 'failed') failed += r._count;
      const key = r.modelKey ?? 'none';
      const m = byModel.get(key) ?? { model: key, credits: 0, requests: 0, costUsd: 0, tokensIn: 0, tokensOut: 0 };
      m.credits += r._sum.credits ?? 0;
      m.requests += r._count;
      m.costUsd += Number(r._sum.costUsd ?? 0);
      m.tokensIn += r._sum.tokensIn ?? 0;
      m.tokensOut += r._sum.tokensOut ?? 0;
      byModel.set(key, m);
    }
    const models = [...byModel.values()].map((m) => ({ ...m, costUsd: Math.round(m.costUsd * 1e6) / 1e6 }));
    const credits = models.reduce((t, m) => t + m.credits, 0);
    out.set(tenantId, {
      period,
      resetsOn: nextPeriodStart(period, plan.anchorDay),
      allowance: plan.creditsPerMonth,
      // Extra credits are spent once a month's plan credits run out
      extraUsed: (await extraUsedBefore(tenantId, period, prisma)) + Math.max(0, credits - plan.creditsPerMonth),
      credits,
      requests: models.reduce((t, m) => t + m.requests, 0),
      failed,
      costUsd: Math.round(models.reduce((t, m) => t + m.costUsd, 0) * 1e6) / 1e6,
      byModel: models.slice(0, 50),
    });
    const q = await aiQuality([tenantId], 30);
    if (!isEmpty(q)) out.get(tenantId)!.quality = q;
  }
  return out;
}
