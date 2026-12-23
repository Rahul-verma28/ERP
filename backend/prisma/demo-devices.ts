// Demo data for attendance machines: two eSSL machines (one online, one offline) and one waiting
// for its first call, a machine ID on every employee but one, two weeks of punches turned into
// attendance, and two codes nobody has yet (one with a name on the machine).
// Usage: npx tsx prisma/demo-devices.ts <tenantId> [<tenantId> …]
// Safe to run again: it clears this business's machines, punches and machine-made attendance first.
// Days HR marked by hand or approved leave are never touched.
import { prisma, db, withPlatform } from '../src/kernel/db';
import { todayIST } from '../src/kernel/gst';
import { savePunches, type RawPunch } from '../src/modules/hr/devices';
import { getConfig } from '../src/modules/hr/setup';

const step = <T>(label: string, fn: () => Promise<T>) =>
  withPlatform(fn, { kind: 'platform' }, { timeoutMs: 600_000 }).then((r) => { console.log(`  ✔ ${label}`); return r; });
/** The same "random" numbers on every run */
const roll = (key: string, mod: number) => { let h = 7; for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % mod; };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 86_400_000));
const hhmmss = (min: number, sec: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

async function seed(tenantId: string) {
  const t = await withPlatform(() => prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }));
  console.log(`\n${t.name} (${tenantId})`);

  await step('cleared old machines, punches and machine-made days', async () => {
    await db().hrPunch.deleteMany({ where: { tenantId } });
    await db().hrDevice.deleteMany({ where: { tenantId } });
    await db().attendance.deleteMany({ where: { tenantId, source: 'device' } });
    await db().employee.updateMany({ where: { tenantId }, data: { deviceCode: null } });
  });

  const now = Date.now();
  const [gate, office] = await step('3 machines', async () => {
    const gate = await db().hrDevice.create({ data: { tenantId, name: 'Main gate', serialNumber: `AHEADDEMO${tenantId.slice(0, 4).toUpperCase()}1`, lastSeenAt: new Date(now - 20_000), lastIp: '49.36.112.18', info: { firmware: 'Ver 8.0.4.3-20200925', users: 11, punchesOnMachine: 2310, machineIp: '192.168.1.201', model: 'eSSL MB20' }, attStamp: '9921', operStamp: '412' } });
    const office = await db().hrDevice.create({ data: { tenantId, name: 'Back office', serialNumber: `AHEADDEMO${tenantId.slice(0, 4).toUpperCase()}2`, lastSeenAt: new Date(now - 2 * 86_400_000), lastIp: '49.36.112.18', info: { firmware: 'Ver 6.60 Apr 25 2019', users: 4, punchesOnMachine: 380, machineIp: '192.168.1.202', model: 'eSSL MB160' }, attStamp: '1204', operStamp: '33' } });
    await db().hrDevice.create({ data: { tenantId, name: 'Warehouse', serialNumber: `AHEADDEMO${tenantId.slice(0, 4).toUpperCase()}3` } });
    return [gate, office];
  });

  const { emps, shifts, cfg, marked } = await step('read employees', async () => {
    const emps = await db().employee.findMany({ where: { tenantId, status: { not: 'exited' } }, orderBy: { code: 'asc' } });
    const shifts = await db().hrShift.findMany({ where: { tenantId } });
    const cfg = await getConfig({ tenantId });
    const from = addDays(todayIST(), -14);
    const marked = await db().attendance.findMany({ where: { tenantId, date: { gte: new Date(`${from}T00:00:00Z`) }, source: { in: ['manual', 'leave', 'self'] } }, select: { employeeId: true, date: true, status: true } });
    return { emps, shifts, cfg, marked };
  });

  // Every employee but the last gets machine ID 1, 2, 3 …; the last one shows how linking works
  const coded = emps.slice(0, Math.max(0, emps.length - 1));
  await step(`machine IDs on ${coded.length} employees`, async () => {
    for (const [i, e] of coded.entries()) await db().employee.update({ where: { id: e.id }, data: { deviceCode: String(i + 1) } });
    for (const [i, e] of coded.entries()) await db().hrDeviceUser.create({ data: { tenantId, deviceId: gate.id, pin: String(i + 1), name: e.name.split(' ')[0] } });
    await db().hrDeviceUser.create({ data: { tenantId, deviceId: gate.id, pin: '21', name: 'Sunil' } });
  });

  const workingDays = cfg.workingDays;
  const today = todayIST();
  const nowMin = toMin(new Date(now + 330 * 60_000).toISOString().slice(11, 16));
  const gateRows: RawPunch[] = [];
  const officeRows: RawPunch[] = [];
  for (let d = -14; d <= 0; d++) {
    const date = addDays(today, d);
    if (!workingDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) && d !== 0) continue;
    for (const [i, e] of coded.entries()) {
      const code = String(i + 1);
      const key = `${e.id}${date}`;
      // Absent or on leave by HR's hand: no punches; one day in 15 the person just didn't come
      if (marked.some((m) => m.employeeId === e.id && iso(m.date) === date && ['absent', 'leave'].includes(m.status))) continue;
      if (roll(key + 'x', 15) === 0) continue;
      const shift = shifts.find((s) => s.id === e.shiftId) ?? shifts.find((s) => s.isDefault);
      const start = toMin(shift?.startsAt ?? '09:30');
      const end = toMin(shift?.endsAt ?? '18:30');
      const inMin = start - 12 + roll(key + 'i', 40); // up to ~28 min after the start
      const outMin = end - 8 + roll(key + 'o', 75);
      const rows = i < 3 && roll(key + 'b', 3) === 0 ? officeRows : gateRows; // a few use the back office
      if (d === 0 && inMin > nowMin) continue;
      rows.push({ code, at: `${date} ${hhmmss(inMin, roll(key + 's', 60))}`, state: 0, verify: roll(key + 'v', 2) ? 1 : 15 });
      if (roll(key + 'd', 6) === 0) rows.push({ code, at: `${date} ${hhmmss(inMin + 1, 5)}`, state: 0, verify: 1 }); // pressed twice
      // Today nobody has left yet; one day in 12 someone forgot to punch out
      if (d < 0 && roll(key + 'f', 12) !== 0) rows.push({ code, at: `${date} ${hhmmss(outMin, roll(key + 't', 60))}`, state: 1, verify: 1 });
    }
    // Two codes nobody has: 21 (Sunil, new, not added in HR yet) and 15 (no name on the machine)
    if (d >= -6) {
      gateRows.push({ code: '21', at: `${date} ${hhmmss(9 * 60 + 25 + roll(date + 'su', 15), 12)}`, state: 0, verify: 1 });
      if (d < 0) gateRows.push({ code: '21', at: `${date} ${hhmmss(18 * 60 + 35 + roll(date + 'so', 30), 40)}`, state: 1, verify: 1 });
    }
    if (d === -2) gateRows.push({ code: '15', at: `${date} 10:02:11`, state: 0, verify: 4 });
  }

  const r1 = await step('punches from Main gate', () => savePunches(tenantId, gate.id, gateRows, 'device'));
  const r2 = await step('punches from Back office', () => savePunches(tenantId, office.id, officeRows, 'device'));
  console.log(`  → ${r1.saved + r2.saved} punches, ${r1.daysUpdated + r2.daysUpdated} attendance days filled, ${r1.unmatched + r2.unmatched} punches waiting for a person`);
}

const ids = process.argv.slice(2);
if (!ids.length) { console.error('Usage: npx tsx prisma/demo-devices.ts <tenantId> …'); process.exit(1); }
(async () => {
  for (const id of ids) await seed(id);
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
