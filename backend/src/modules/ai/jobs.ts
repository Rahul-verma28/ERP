import { prisma, withPlatform } from '../../kernel/db';
import { JobTally } from '../../kernel/jobs';
import { settle, STALE_MS } from './wallet';

// Releases credits held by AI calls that never finished (a server restart mid-answer).

export async function runAiSweep(now = new Date()) {
  const tally = new JobTally();
  const stale = await prisma.aiRequest.findMany({ where: { status: 'running', createdAt: { lt: new Date(now.getTime() - STALE_MS) } }, select: { id: true }, take: 1000 });
  for (const r of stale) {
    await tally.item(`ai request ${r.id}`, () => withPlatform(() => settle(r.id, { status: 'failed', credits: 0, error: 'Did not finish; credits released' })));
  }
  tally.note(stale.length > 0 && `${stale.length} unfinished AI call${stale.length === 1 ? '' : 's'} released`);

  // Chats older than each business's "Keep chat history for" days
  const settings = await prisma.aiSettings.findMany({ select: { tenantId: true, historyDays: true } });
  const keep = new Map(settings.map((s) => [s.tenantId, s.historyDays]));
  const tenants = await prisma.aiConversation.groupBy({ by: ['tenantId'], _count: true });
  let removed = 0;
  for (const { tenantId } of tenants) {
    await tally.item(`ai chats ${tenantId}`, async () => {
      const days = keep.get(tenantId) ?? 90;
      const out = await prisma.aiConversation.deleteMany({ where: { tenantId, updatedAt: { lt: new Date(now.getTime() - days * 86_400_000) } } });
      removed += out.count;
    });
  }
  tally.note(removed > 0 && `${removed} old chat${removed === 1 ? '' : 's'} deleted`);
  return tally;
}
