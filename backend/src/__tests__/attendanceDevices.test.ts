import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import * as setup from '../modules/hr/setup';
import * as emp from '../modules/hr/employees';
import * as time from '../modules/hr/time';
import * as dev from '../modules/hr/devices';
import { parseAttlog, parseUsers } from '../modules/hr/adms';

// Attendance machines: punches become clock-in and clock-out, a hand-marked day always wins,
// a double press is one punch, a night shift's morning punch closes the night before, unknown
// codes wait in the unmatched list, and nothing but the user ID and name is read from a machine.

class Rollback extends Error {}
async function rolledBack(fn: () => Promise<void>) {
  try {
    await withPlatform(async () => { await fn(); throw new Rollback(); }, { kind: 'platform' }, { timeoutMs: 120_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}
afterAll(() => prisma.$disconnect());

async function prepare() {
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const user = await db().user.create({ data: { name: 'HR', email: `adms-${n}@example.test`, mobile: `+917${n}` } });
  const tenant = await db().tenant.create({ data: { name: `ADMS ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: user.id, billingStateCode: '09', gstin: '09AAACH7409R1ZZ' } });
  const roleId = (await prisma.role.findFirstOrThrow({ where: { key: 'owner', tenantId: null }, select: { id: true } })).id;
  const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: user.id, memberId: randomUUID(), roleId, sessionId: randomUUID(), branchIds: [], scope: 'all' };
  await setup.ensureHr(ctx); // default shift 09:30–18:30, 60 min break, 15 min grace
  return { ctx, n };
}
const att = (employeeId: string, date: string) => db().attendance.findFirst({ where: { employeeId, date: new Date(`${date}T00:00:00Z`) } });

describe('attendance machines', () => {
  it('reads ADMS punch lines and keeps only user ID and name from user lines', () => {
    expect(parseAttlog('1\t2026-12-01 09:31:05\t0\t1\t0\t0\r\n\n22\t2026-12-01 18:40:00\t1\t15')).toEqual([
      { code: '1', at: '2026-12-01 09:31:05', state: 0, verify: 1 },
      { code: '22', at: '2026-12-01 18:40:00', state: 1, verify: 15 },
    ]);
    const users = parseUsers('USER PIN=1\tName=Amit\tPri=0\tPasswd=1234\tCard=99887766\nFP PIN=1\tFID=6\tTMP=SECRET==\nFACE PIN=1\tTMP=SECRET==\nOPLOG 4\t0\t2026-12-01 09:00:00');
    expect(users).toEqual([{ pin: '1', name: 'Amit' }]);
    expect(JSON.stringify(users)).not.toMatch(/1234|99887766|SECRET/);
  });

  it('turns punches into attendance, skips double presses and never overwrites a hand-marked day', async () => {
    await rolledBack(async () => {
      const { ctx, n } = await prepare();
      const a = await emp.createEmployee(ctx, emp.EmployeeInput.parse({ name: 'Amit Kumar', joinedOn: '2026-01-01', deviceCode: '1' }));
      const b = await emp.createEmployee(ctx, emp.EmployeeInput.parse({ name: 'Imran', joinedOn: '2026-01-01' }));
      await expect(emp.createEmployee(ctx, emp.EmployeeInput.parse({ name: 'Copy', joinedOn: '2026-01-01', deviceCode: '1' }))).rejects.toThrow('device code');
      const device = await dev.createDevice(ctx, dev.DeviceInput.parse({ name: 'Gate', serialNumber: `sim${n}` }));
      expect(device.serialNumber).toBe(`SIM${n}`);
      expect(device.status).toBe('waiting');

      // HR marked Amit absent on the 2nd by hand
      await time.markAttendance(ctx, time.MarkInput.parse({ date: '2026-12-02', rows: [{ employeeId: a.id, status: 'absent' }] }));
      const r = await dev.savePunches(ctx.tenantId, device.id, [
        { code: '1', at: '2026-12-01 09:50:00' }, // 5 min late: shift 09:30 plus 15 min grace
        { code: '1', at: '2026-12-01 09:52:30' }, // pressed again: same punch
        { code: '1', at: '2026-12-01 19:30:00' },
        { code: '1', at: '2026-12-02 09:30:00' },
        { code: '1', at: '2026-12-02 18:30:00' },
        { code: '7', at: '2026-12-01 09:00:00' }, // nobody has code 7 yet
        { code: '1', at: 'nonsense' },
      ], 'device');
      expect(r).toMatchObject({ received: 7, saved: 6, rejected: 1, unmatched: 1 });
      expect(await att(a.id, '2026-12-01')).toMatchObject({ clockIn: '09:50', clockOut: '19:30', lateMinutes: 5, workedMinutes: 520, overtimeMinutes: 40, source: 'device', status: 'present', notes: '2 punches on the machine' });
      expect(await att(a.id, '2026-12-02')).toMatchObject({ status: 'absent', source: 'manual', clockIn: null });

      // Sent again: nothing new
      expect((await dev.savePunches(ctx.tenantId, device.id, [{ code: '1', at: '2026-12-01 09:50:00' }], 'device')).saved).toBe(0);

      // Code 7 waits until HR gives it to Imran; then his day appears
      expect((await dev.unmatchedCodes(ctx)).data).toMatchObject([{ deviceCode: '7', punches: 1 }]);
      expect(await dev.linkCode(ctx, dev.LinkInput.parse({ deviceCode: '7', employeeId: b.id }))).toEqual({ employee: 'Imran', punches: 1 });
      expect(await att(b.id, '2026-12-01')).toMatchObject({ clockIn: '09:00', clockOut: null, source: 'device' });
      expect((await dev.unmatchedCodes(ctx)).data).toEqual([]);
      await expect(dev.linkCode(ctx, dev.LinkInput.parse({ deviceCode: '1', employeeId: b.id }))).rejects.toThrow('already has device code 7');

      // Changing Imran's code lets his old punches go and clears the day they made
      const full = await emp.getEmployee(ctx, b.id);
      await emp.updateEmployee(ctx, b.id, emp.EmployeeInput.parse({ name: full.name, joinedOn: '2026-01-01', deviceCode: '8' }), full.version);
      expect(await att(b.id, '2026-12-01')).toBeNull();
      expect((await dev.unmatchedCodes(ctx)).data).toMatchObject([{ deviceCode: '7' }]);

      // HR corrects a machine day by hand: the next punch for that day doesn't undo it
      await time.markAttendance(ctx, time.MarkInput.parse({ date: '2026-12-01', rows: [{ employeeId: a.id, status: 'half_day' }] }));
      await dev.savePunches(ctx.tenantId, device.id, [{ code: '1', at: '2026-12-01 20:00:00' }], 'device');
      expect(await att(a.id, '2026-12-01')).toMatchObject({ status: 'half_day', source: 'manual' });

      // Day-first dates from Indian software files are understood
      expect((await dev.importPunches(ctx, dev.ImportInput.parse({ rows: [{ code: '1', at: '03/12/2026 09:40' }, { code: '1', at: '3-12-2026 18:45:10' }] }))).saved).toBe(2);
      expect(await att(a.id, '2026-12-03')).toMatchObject({ clockIn: '09:40', clockOut: '18:45', lateMinutes: 0 });
    });
  });

  it('puts a night shift’s morning punch on the night before', async () => {
    await rolledBack(async () => {
      const { ctx } = await prepare();
      const night = await setup.saveShift(ctx, setup.ShiftInput.parse({ name: 'Night', startsAt: '22:00', endsAt: '06:00', breakMinutes: 30, isNight: true }));
      const g = await emp.createEmployee(ctx, emp.EmployeeInput.parse({ name: 'Guard', joinedOn: '2026-01-01', deviceCode: '50', shiftId: night.id }));
      await dev.savePunches(ctx.tenantId, null, [{ code: '50', at: '2026-12-04 21:58:00' }, { code: '50', at: '2026-12-05 06:10:00' }], 'import');
      expect(await att(g.id, '2026-12-04')).toMatchObject({ clockIn: '21:58', clockOut: '06:10', workedMinutes: 462, lateMinutes: 0 });
      expect(await att(g.id, '2026-12-05')).toBeNull();
    });
  });
});
