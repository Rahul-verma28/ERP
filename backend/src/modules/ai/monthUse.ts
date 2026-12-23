import { db } from '../../kernel/db';
import type { TenantCtx } from '../../kernel/context';
import { currentPeriod, planAi } from './settings';

// Settings › AI: this credit period's use by person and by feature. Counts the same credits the
// limits do (spent plus held for a call still running), so a bar at 100% is a person who is stopped.

const MANAGERS = ['owner', 'admin'];

export async function monthUse(ctx: TenantCtx) {
  const plan = await planAi(ctx.tenantId);
  const period = currentPeriod(plan.anchorDay);
  const [members, byUser, byFeature] = await Promise.all([
    db().tenantMember.findMany({ where: { tenantId: ctx.tenantId, status: 'active' }, select: { userId: true, user: { select: { name: true } }, role: { select: { id: true, name: true, key: true, tenantId: true } } } }),
    db().$queryRaw<{ user_id: string | null; credits: number }[]>`
      SELECT user_id, SUM(CASE WHEN status = 'running' THEN credits_reserved ELSE credits END)::int AS credits
        FROM ai_requests WHERE tenant_id = ${ctx.tenantId}::uuid AND period_start = ${period}::date GROUP BY user_id`,
    db().$queryRaw<{ feature: string; credits: number; times: number }[]>`
      SELECT feature, SUM(CASE WHEN status = 'running' THEN credits_reserved ELSE credits END)::int AS credits, COUNT(*) FILTER (WHERE status IN ('ok', 'running'))::int AS times
        FROM ai_requests WHERE tenant_id = ${ctx.tenantId}::uuid AND period_start = ${period}::date GROUP BY feature`,
  ]);
  const used = new Map(byUser.map((r) => [r.user_id, r.credits]));
  const people = members
    .map((m) => ({
      userId: m.userId,
      name: m.user.name,
      role: { id: m.role.id, name: m.role.name },
      /** Owner and Admin: no limit unless one is set for them */
      manager: m.role.tenantId === null && MANAGERS.includes(m.role.key),
      used: used.get(m.userId) ?? 0,
    }))
    .sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  const here = new Set(members.map((m) => m.userId));
  return {
    period,
    people,
    /** Credits used by nobody in the list: work AHEAD does on its own, and people who left */
    automations: used.get(null) ?? 0,
    left: byUser.filter((r) => r.user_id && !here.has(r.user_id)).reduce((t, r) => t + r.credits, 0),
    features: byFeature.filter((f) => f.credits > 0 || f.times > 0).sort((a, b) => b.credits - a.credits || b.times - a.times),
  };
}
