import { prisma } from '../../kernel/db';
import { claimOnce, notifyMember, sendMessage } from '../notifications/service';

// "Credits running low" for the owner (Settings › AI › Email me when credits run low): once at 80%
// of the month's credits and once when they run out, each once a credit period, in the app and by
// email. Sent outside the call's transaction; a failure here never fails the AI call.

const METER = 'ai_credits';

/** After a call is charged: did it take the business past 80%? */
export async function creditAlert(tenantId: string, done: { periodStart: Date } | null) {
  if (!done) return;
  try {
    const w = await prisma.usageWallet.findUnique({ where: { tenantId_meter_periodStart: { tenantId, meter: METER, periodStart: done.periodStart } } });
    if (w && w.allowance > 0 && w.used >= w.allowance * 0.8) await sendCreditAlert(tenantId, w.used >= w.allowance ? 100 : 80, w.used, w.allowance, done.periodStart);
  } catch (e) {
    console.error('[ai] credit alert:', e instanceof Error ? e.message : e);
  }
}

/** A call was refused because the business's credits ran out */
export async function creditsRanOut(tenantId: string, period: string) {
  try {
    const w = await prisma.usageWallet.findUnique({ where: { tenantId_meter_periodStart: { tenantId, meter: METER, periodStart: new Date(`${period}T00:00:00Z`) } } });
    // Refused with a little left (a long question): "running low"; with next to nothing: "used up"
    if (w) await sendCreditAlert(tenantId, w.used >= w.allowance * 0.95 ? 100 : 80, w.used, w.allowance, w.periodStart);
  } catch (e) {
    console.error('[ai] credit alert:', e instanceof Error ? e.message : e);
  }
}

export async function sendCreditAlert(tenantId: string, level: 80 | 100, used: number, allowance: number, periodStart: Date) {
  if (process.env.NODE_ENV === 'test') return;
  const settings = await prisma.aiSettings.findUnique({ where: { tenantId }, select: { alerts: true } });
  if (settings && !settings.alerts) return;
  const period = periodStart.toISOString().slice(0, 10);
  // Once a period per level: the unique key refuses a second one, even from another server
  if (!(await claimOnce(tenantId, `ai.credits.${level}`, `ai-credits:${tenantId}:${period}:${level}`))) return;
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
  const owners = await prisma.tenantMember.findMany({ where: { tenantId, status: 'active', role: { key: 'owner' } }, select: { user: { select: { id: true, email: true, name: true } } } });
  const n = (x: number) => x.toLocaleString('en-IN');
  const title = level === 100 ? 'AI credits used up' : 'AI credits running low';
  const body =
    level === 100
      ? `${tenant?.name ?? 'Your business'} has used all ${n(allowance)} AI credits for this period. AI answers are paused until they reset or more credits are added.`
      : `${tenant?.name ?? 'Your business'} has used ${n(used)} of ${n(allowance)} AI credits this period (${Math.round((used / allowance) * 100)}%).`;
  for (const { user } of owners) {
    await notifyMember(tenantId, user.id, title, body, '/app/settings/ai');
    if (user.email) {
      await sendMessage({ channel: 'email', to: user.email, template: `ai.credits.${level}`, subject: title, text: `Hi ${user.name ?? ''},\n\n${body}\n\nSee usage and the reset date in Settings › AI. For more credits, ask AHEAD or your partner.\n\nAHEAD` }).catch(() => undefined);
    }
  }
}
