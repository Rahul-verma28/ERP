import { prisma } from '../../kernel/db';
import { planAi, currentPeriod } from './settings';
import { aiQuality, isEmpty, type AiQuality } from './quality';

// AI use per business for the Console's daily report: counts and cost only, never any text,
// with the last 30 days' quality (failures, speed, verified answers, thumbs, safety flags).

export interface AiUsageReport {
  period: string;
  credits: number;
  requests: number;
  failed: number;
  costUsd: number;
  byModel: { model: string; credits: number; requests: number; costUsd: number }[];
  quality?: AiQuality;
}

/** This credit period's AI use for each business that used AI in it */
export async function aiUsageReports(tenantIds: string[]): Promise<Map<string, AiUsageReport>> {
  const out = new Map<string, AiUsageReport>();
  const used = await prisma.aiRequest.groupBy({ by: ['tenantId'], where: { tenantId: { in: tenantIds }, createdAt: { gt: new Date(Date.now() - 32 * 86_400_000) } }, _count: true });
  for (const { tenantId } of used) {
    const period = currentPeriod((await planAi(tenantId)).anchorDay);
    const rows = await prisma.aiRequest.groupBy({
      by: ['modelKey', 'status'],
      where: { tenantId, periodStart: new Date(`${period}T00:00:00Z`) },
      _sum: { credits: true, costUsd: true },
      _count: true,
    });
    if (!rows.length) continue;
    const byModel = new Map<string, { model: string; credits: number; requests: number; costUsd: number }>();
    let failed = 0;
    for (const r of rows) {
      if (r.status === 'failed') failed += r._count;
      const key = r.modelKey ?? 'none';
      const m = byModel.get(key) ?? { model: key, credits: 0, requests: 0, costUsd: 0 };
      m.credits += r._sum.credits ?? 0;
      m.requests += r._count;
      m.costUsd += Number(r._sum.costUsd ?? 0);
      byModel.set(key, m);
    }
    const models = [...byModel.values()].map((m) => ({ ...m, costUsd: Math.round(m.costUsd * 1e6) / 1e6 }));
    out.set(tenantId, {
      period,
      credits: models.reduce((t, m) => t + m.credits, 0),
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
