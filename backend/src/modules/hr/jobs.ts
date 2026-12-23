import { prisma, withTenant } from '../../kernel/db';
import { JobTally } from '../../kernel/jobs';
import { audit } from '../audit/service';
import { db } from '../../kernel/db';
import { switchOffLogin } from './settlement';

// Hourly: people on notice whose last day has passed (India time) are marked as left, so they stop
// showing in attendance, payroll and pickers. Each business runs on its own.

export async function runHrLeavers(now = new Date()) {
  const tally = new JobTally();
  const today = new Date(`${new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
  const due = await prisma.employee.findMany({ where: { status: 'on_notice', exitOn: { lt: today } }, select: { id: true, tenantId: true } });
  let left = 0;
  for (const e of due) {
    await tally.item(`employee ${e.id}`, async () => {
      await withTenant({ kind: 'system', tenantId: e.tenantId }, async () => {
        const { count } = await db().employee.updateMany({ where: { id: e.id, status: 'on_notice', exitOn: { lt: today } }, data: { status: 'exited', version: { increment: 1 } } });
        if (!count) return;
        await audit({ action: 'hr.employee.left', entity: 'employee', entityId: e.id });
        left++;
      });
    });
  }
  // Logins to switch off once the last day has passed (asked for on the settlement)
  const logins = await prisma.hrSettlement.findMany({ where: { status: { not: 'draft' }, loginOff: true, loginOffAt: null, exitOn: { lt: today } }, select: { id: true, tenantId: true } });
  for (const s of logins) await tally.item(`settlement ${s.id}`, () => withTenant({ kind: 'system', tenantId: s.tenantId }, () => switchOffLogin({ tenantId: s.tenantId }, s.id)));
  tally.note(left > 0 && `${left} marked as left`);
  return tally;
}
