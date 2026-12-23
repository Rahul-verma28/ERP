import { prisma, withTenant } from '../../kernel/db';
import { JobTally } from '../../kernel/jobs';
import { audit } from '../audit/service';
import { db } from '../../kernel/db';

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
  tally.note(left > 0 && `${left} marked as left`);
  return tally;
}
