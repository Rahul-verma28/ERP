import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { db } from '../../kernel/db';
import { AppError, notFound } from '../../kernel/errors';
import type { TenantCtx } from '../../kernel/context';
import { todayIST } from '../../kernel/gst';
import { DateStr } from '../../kernel/query';
import { env } from '../../config/env';
import { audit } from '../audit/service';
import { shiftMinutes, toMinutes } from './setup';
import { minutes } from './time';

// Attendance machines (eSSL / ZKTeco) and their punches. A machine pushes every punch to us over
// ADMS (adms.ts); an HR person can also import a punch file from any machine. Every punch is kept
// as it came (hr_punches). For each person and day the first punch becomes clock-in and the last
// becomes clock-out, and late and overtime come from their shift, as for a hand-marked day.
// A day HR marked by hand, approved leave or the person's own clock-in is never overwritten.
// Machines are in India: their clock is read as India time.

const IST_MIN = 330;
/** Two punches this close together are one punch pressed twice */
const DOUBLE_PUNCH_MIN = 5;
/** A machine that has not called in for this long is shown as offline (it calls every 10 s) */
const ONLINE_MS = 3 * 60_000;

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(day(s).getTime() + n * 86_400_000));
const toInstant = (date: string, time: string) => new Date(Date.parse(`${date}T${time}Z`) - IST_MIN * 60_000);
const small = (n: unknown) => { const v = Number(n); return Number.isInteger(v) && v >= 0 && v < 32_000 ? v : 0; };

export const DeviceCode = z.string().trim().regex(/^[0-9A-Za-z]{1,20}$/, 'Digits and letters only, up to 20');
const AT = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
/** Files from Indian software write the day first: 19/12/2026 09:05 or 19-12-2026 9:05:30 */
const DAY_FIRST = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/;
function normaliseAt(raw: string) {
  const m = DAY_FIRST.exec(raw);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')} ${m[4].padStart(2, '0')}:${m[5]}:${m[6] ?? '00'}` : raw;
}

export interface RawPunch { code: string; at: string; state?: number; verify?: number }
type ShiftLite = { startsAt: string; endsAt: string; breakMinutes: number; graceMinutes: number; isNight: boolean };

/** The work day a punch belongs to: on a night shift the early-morning punches close the day before */
function workDay(date: string, time: string, shift: ShiftLite | null) {
  if (!shift?.isNight) return date;
  const start = toMinutes(shift.startsAt);
  const end = toMinutes(shift.endsAt);
  if (end > start) return date;
  // Half way between the end of the shift and the next start, e.g. 06:00 and 22:00 → 14:00
  return toMinutes(time) < Math.round((end + start) / 2) ? addDays(date, -1) : date;
}

const employedOn = (e: { joinedOn: Date; exitOn: Date | null }, date: string) => iso(e.joinedOn) <= date && (!e.exitOn || iso(e.exitOn) >= date);

/**
 * Saves punches (duplicates skipped) and refreshes the attendance of the days they touch.
 * Runs inside the tenant's transaction.
 */
export async function savePunches(tenantId: string, deviceId: string | null, rows: RawPunch[], source: 'device' | 'import') {
  const maxDay = addDays(todayIST(), 1);
  const valid: { code: string; date: string; time: string; state: number; verify: number }[] = [];
  let rejected = 0;
  for (const r of rows) {
    const code = String(r.code ?? '').trim();
    const m = AT.exec(normaliseAt(String(r.at ?? '').trim()));
    const date = m?.[1];
    const ok = m && date && DeviceCode.safeParse(code).success && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && iso(day(date)) === date && date >= '2000-01-01' && date <= maxDay && Number(m[2]) < 24 && Number(m[3]) < 60 && Number(m[4] ?? 0) < 60;
    if (!ok) { rejected++; continue; }
    valid.push({ code, date: date!, time: `${m![2]}:${m![3]}:${m![4] ?? '00'}`, state: small(r.state), verify: small(r.verify) });
  }
  if (!valid.length) return { received: rows.length, saved: 0, duplicates: 0, rejected, unmatched: 0, daysUpdated: 0 };

  const codes = [...new Set(valid.map((v) => v.code))];
  const emps = await db().employee.findMany({ where: { tenantId, deviceCode: { in: codes } }, select: { id: true, deviceCode: true } });
  const byCode = new Map(emps.map((e) => [e.deviceCode!, e.id]));
  const data = valid.map((v) => ({ tenantId, deviceId, employeeId: byCode.get(v.code) ?? null, deviceCode: v.code, punchedAt: toInstant(v.date, v.time), localDate: day(v.date), localTime: v.time, state: v.state, verify: v.verify, source }));
  let saved = 0;
  for (let i = 0; i < data.length; i += 1000) saved += (await db().hrPunch.createMany({ data: data.slice(i, i + 1000), skipDuplicates: true })).count;

  // A punch on day D can close day D-1 on a night shift, so both are looked at
  const pairs = data.filter((d) => d.employeeId).flatMap((d) => [{ employeeId: d.employeeId!, date: iso(d.localDate) }, { employeeId: d.employeeId!, date: addDays(iso(d.localDate), -1) }]);
  const daysUpdated = saved ? await recomputeDays(tenantId, pairs) : 0;
  if (deviceId && saved) {
    const last = data.reduce((a, b) => (b.punchedAt > a ? b.punchedAt : a), data[0].punchedAt);
    await db().hrDevice.updateMany({ where: { id: deviceId, OR: [{ lastPunchAt: null }, { lastPunchAt: { lt: last } }] }, data: { lastPunchAt: last } });
  }
  return { received: rows.length, saved, duplicates: valid.length - saved, rejected, unmatched: data.filter((d) => !d.employeeId).length, daysUpdated };
}

/**
 * Works out clock-in, clock-out, late and overtime for these people and days from their punches.
 * Only days with no mark or a machine mark are written; a day left with no punches is cleared.
 */
export async function recomputeDays(tenantId: string, pairs: { employeeId: string; date: string }[]) {
  const today = todayIST();
  const keys = [...new Map(pairs.filter((p) => p.date <= today).map((p) => [`${p.employeeId}|${p.date}`, p])).values()];
  if (!keys.length) return 0;
  const empIds = [...new Set(keys.map((k) => k.employeeId))];
  const dates = keys.map((k) => k.date).sort();
  const from = dates[0];
  const to = dates[dates.length - 1];
  const [emps, shifts, punches, existing] = await Promise.all([
    db().employee.findMany({ where: { tenantId, id: { in: empIds } }, select: { id: true, shiftId: true, joinedOn: true, exitOn: true } }),
    db().hrShift.findMany({ where: { tenantId } }),
    db().hrPunch.findMany({ where: { tenantId, employeeId: { in: empIds }, localDate: { gte: day(from), lte: day(addDays(to, 1)) } }, select: { employeeId: true, localDate: true, localTime: true }, orderBy: { punchedAt: 'asc' } }),
    db().attendance.findMany({ where: { tenantId, employeeId: { in: empIds }, date: { gte: day(from), lte: day(to) } } }),
  ]);
  const shiftOf = (empId: string) => { const e = emps.find((x) => x.id === empId); return shifts.find((s) => s.id === e?.shiftId) ?? shifts.find((s) => s.isDefault) ?? null; };
  const times = new Map<string, string[]>();
  for (const p of punches) {
    const k = `${p.employeeId}|${workDay(iso(p.localDate), p.localTime, shiftOf(p.employeeId!))}`;
    const list = times.get(k) ?? [];
    const prev = list[list.length - 1];
    // Pressed twice within a few minutes: one punch
    if (!prev || toMinutes(p.localTime) - toMinutes(prev) >= DOUBLE_PUNCH_MIN || toMinutes(p.localTime) < toMinutes(prev)) list.push(p.localTime);
    times.set(k, list);
  }

  let changed = 0;
  for (const k of keys) {
    const e = emps.find((x) => x.id === k.employeeId);
    if (!e || !employedOn(e, k.date)) continue;
    const row = existing.find((r) => r.employeeId === k.employeeId && iso(r.date) === k.date);
    // A day HR marked, approved leave or the person's own clock-in stays as it is
    if (row && row.source !== 'device') continue;
    const list = times.get(`${k.employeeId}|${k.date}`) ?? [];
    if (!list.length) {
      if (row) { await db().attendance.delete({ where: { id: row.id } }); changed++; }
      continue;
    }
    const shift = shiftOf(k.employeeId);
    const clockIn = list[0].slice(0, 5);
    const lastTime = list.length > 1 ? list[list.length - 1].slice(0, 5) : null;
    const clockOut = lastTime && lastTime !== clockIn ? lastTime : null;
    const m = minutes(shift, clockIn, clockOut);
    const status = clockOut && shift && m.worked < shiftMinutes(shift) / 2 ? 'half_day' : 'present';
    const values = { status, clockIn, clockOut, workedMinutes: m.worked, lateMinutes: m.late, overtimeMinutes: m.overtime, source: 'device', notes: `${list.length} punch${list.length === 1 ? '' : 'es'} on the machine` };
    if (row && row.status === values.status && row.clockIn === clockIn && row.clockOut === clockOut && row.workedMinutes === m.worked && row.lateMinutes === m.late && row.overtimeMinutes === m.overtime && row.notes === values.notes) continue;
    await db().attendance.upsert({ where: { employeeId_date: { employeeId: k.employeeId, date: day(k.date) } }, create: { ...values, tenantId, employeeId: k.employeeId, date: day(k.date) }, update: values });
    changed++;
  }
  return changed;
}

/**
 * An employee's device code was set or changed: punches with the new code become theirs, punches
 * with the old code are let go, and the days involved are worked out again.
 */
export async function rematchEmployee(tenantId: string, employeeId: string, oldCode: string | null, newCode: string | null) {
  if (oldCode === newCode) return;
  const touched: { employeeId: string; date: string }[] = [];
  if (oldCode) {
    const old = await db().hrPunch.findMany({ where: { tenantId, employeeId, deviceCode: oldCode }, select: { localDate: true } });
    await db().hrPunch.updateMany({ where: { tenantId, employeeId, deviceCode: oldCode }, data: { employeeId: null } });
    touched.push(...old.flatMap((p) => [{ employeeId, date: iso(p.localDate) }, { employeeId, date: addDays(iso(p.localDate), -1) }]));
  }
  if (newCode) {
    const now = await db().hrPunch.findMany({ where: { tenantId, deviceCode: newCode, OR: [{ employeeId: null }, { employeeId: { not: employeeId } }] }, select: { localDate: true } });
    await db().hrPunch.updateMany({ where: { tenantId, deviceCode: newCode }, data: { employeeId } });
    touched.push(...now.flatMap((p) => [{ employeeId, date: iso(p.localDate) }, { employeeId, date: addDays(iso(p.localDate), -1) }]));
  }
  await recomputeDays(tenantId, touched);
}

// ── Machines ──

export const DeviceInput = z.object({
  name: z.string().trim().min(2, 'Give the machine a name, e.g. Main gate').max(60),
  serialNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9\-_]{6,40}$/, 'The serial number is on the sticker behind the machine: letters and digits'),
  branchId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
});
export const DevicePatch = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  branchId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
  isActive: z.boolean().optional(),
  version: z.number().int(),
});

function deviceView(d: Prisma.HrDeviceGetPayload<object>, extra: { punchesToday: number; users: number; branch: string | null }) {
  const online = !!d.lastSeenAt && Date.now() - d.lastSeenAt.getTime() < ONLINE_MS;
  const info = (d.info ?? {}) as Record<string, unknown>;
  return {
    id: d.id, name: d.name, serialNumber: d.serialNumber, branchId: d.branchId, branch: extra.branch, isActive: d.isActive, version: d.version,
    status: !d.isActive ? 'inactive' : !d.lastSeenAt ? 'waiting' : online ? 'online' : 'offline',
    lastSeenAt: d.lastSeenAt, lastPunchAt: d.lastPunchAt, lastIp: d.lastIp,
    firmware: (info.firmware as string) ?? null, model: (info.model as string) ?? null,
    usersOnMachine: extra.users, punchesToday: extra.punchesToday,
    fetching: !!d.pendingCommand, createdAt: d.createdAt,
  };
}

export async function listDevices(ctx: TenantCtx) {
  const [devices, branches] = await Promise.all([
    db().hrDevice.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { createdAt: 'asc' } }),
    db().branch.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, name: true } }),
  ]);
  const ids = devices.map((d) => d.id);
  const [today, users] = ids.length ? await Promise.all([
    db().hrPunch.groupBy({ by: ['deviceId'], where: { tenantId: ctx.tenantId, deviceId: { in: ids }, localDate: day(todayIST()) }, _count: true }),
    db().hrDeviceUser.groupBy({ by: ['deviceId'], where: { tenantId: ctx.tenantId, deviceId: { in: ids } }, _count: true }),
  ]) : [[], []];
  const data = devices.map((d) => deviceView(d, {
    punchesToday: today.find((t) => t.deviceId === d.id)?._count ?? 0,
    users: users.find((u) => u.deviceId === d.id)?._count ?? 0,
    branch: branches.find((b) => b.id === d.branchId)?.name ?? null,
  }));
  return { data, setup: setupInfo(), counts: { all: data.length, online: data.filter((d) => d.status === 'online').length, offline: data.filter((d) => d.status === 'offline').length, waiting: data.filter((d) => d.status === 'waiting').length } };
}

/** What to type into the machine's Cloud server / ADMS menu */
export function setupInfo() {
  const host = process.env.ADMS_HOST || new URL(env.APP_URL).hostname;
  const port = Number(process.env.ADMS_PORT || (env.NODE_ENV === 'production' ? 80 : env.PORT));
  return { serverAddress: host, serverPort: port, https: false, path: '/iclock/cdata', proxy: false };
}

async function checkBranch(ctx: TenantCtx, branchId?: string | null) {
  if (branchId && !(await db().branch.findFirst({ where: { id: branchId, tenantId: ctx.tenantId } }))) throw new AppError('VALIDATION_FAILED', 'Choose a branch from the list.', { fields: { branchId: 'Choose a branch from the list' } });
}

export async function createDevice(ctx: TenantCtx, b: z.infer<typeof DeviceInput>) {
  await checkBranch(ctx, b.branchId);
  try {
    // The serial is unique across every business; another business's machine is not visible here, so the clash shows on insert
    const d = await db().hrDevice.create({ data: { tenantId: ctx.tenantId, name: b.name, serialNumber: b.serialNumber, branchId: b.branchId ?? null, createdBy: ctx.userId } });
    await audit({ action: 'hr.device.create', entity: 'hr_device', entityId: d.id, after: { name: d.name, serialNumber: d.serialNumber } });
    return (await listDevices(ctx)).data.find((x) => x.id === d.id)!;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new AppError('CONFLICT', 'A machine with this serial number is already added. If it is yours and you can’t see it, ask AHEAD support to move it.', { fields: { serialNumber: 'Already added' } });
    }
    throw e;
  }
}

async function findDevice(ctx: TenantCtx, id: string) {
  const d = await db().hrDevice.findFirst({ where: { id, tenantId: ctx.tenantId } });
  if (!d) throw notFound('Machine');
  return d;
}

export async function updateDevice(ctx: TenantCtx, id: string, b: z.infer<typeof DevicePatch>) {
  const d = await findDevice(ctx, id);
  if (d.version !== b.version) throw new AppError('CONFLICT', 'Someone else changed this machine. Reload and try again.');
  await checkBranch(ctx, b.branchId);
  const { version: _v, ...rest } = b;
  await db().hrDevice.update({ where: { id }, data: { ...rest, version: { increment: 1 } } });
  await audit({ action: 'hr.device.update', entity: 'hr_device', entityId: id, before: { name: d.name, isActive: d.isActive }, after: rest });
  return (await listDevices(ctx)).data.find((x) => x.id === id)!;
}

/** Removes the machine. Its punches and the attendance made from them stay. */
export async function deleteDevice(ctx: TenantCtx, id: string) {
  const d = await findDevice(ctx, id);
  await db().hrDevice.delete({ where: { id } });
  await audit({ action: 'hr.device.delete', entity: 'hr_device', entityId: id, before: { name: d.name, serialNumber: d.serialNumber } });
}

/** Asks the machine to send every punch it holds again (it reconnects and starts from the beginning) */
export async function refetchDevice(ctx: TenantCtx, id: string) {
  const d = await findDevice(ctx, id);
  if (!d.isActive) throw new AppError('CONFLICT', 'Make the machine active first.');
  await db().hrDevice.update({ where: { id }, data: { attStamp: null, pendingCommand: 'CHECK', commandId: { increment: 1 }, commandSentAt: null } });
  return (await listDevices(ctx)).data.find((x) => x.id === id)!;
}

// ── Punches ──

export const PunchList = z.object({
  from: DateStr.optional(),
  to: DateStr.optional(),
  employeeId: z.string().uuid().optional(),
  deviceId: z.string().uuid().optional(),
  matched: z.enum(['yes', 'no']).optional(),
  q: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().uuid().optional(),
});

export async function listPunches(ctx: TenantCtx, q: z.infer<typeof PunchList>, reach: string[] | null) {
  const where: Prisma.HrPunchWhereInput = {
    tenantId: ctx.tenantId,
    ...(q.from || q.to ? { localDate: { ...(q.from ? { gte: day(q.from) } : {}), ...(q.to ? { lte: day(q.to) } : {}) } } : {}),
    ...(q.deviceId ? { deviceId: q.deviceId } : {}),
    ...(q.q ? { deviceCode: { startsWith: q.q } } : {}),
  };
  const empFilter: Prisma.HrPunchWhereInput = q.employeeId ? { employeeId: q.employeeId } : q.matched === 'no' ? { employeeId: null } : q.matched === 'yes' ? { employeeId: { not: null } } : {};
  // A person who sees only their team sees only their team's punches (unmatched ones belong to no one)
  const reachFilter: Prisma.HrPunchWhereInput = reach ? { employeeId: { in: reach } } : {};
  const full = { AND: [where, empFilter, reachFilter] };
  const [rows, total, unmatched] = await Promise.all([
    db().hrPunch.findMany({ where: full, orderBy: [{ punchedAt: 'desc' }, { id: 'desc' }], take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) }),
    db().hrPunch.count({ where: full }),
    db().hrPunch.count({ where: { AND: [where, { employeeId: null }] } }),
  ]);
  const page = rows.slice(0, q.limit);
  const [emps, devices] = await Promise.all([
    db().employee.findMany({ where: { tenantId: ctx.tenantId, id: { in: [...new Set(page.map((p) => p.employeeId).filter(Boolean) as string[])] } }, select: { id: true, name: true, code: true } }),
    db().hrDevice.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, name: true } }),
  ]);
  return {
    data: page.map((p) => {
      const e = emps.find((x) => x.id === p.employeeId);
      return { id: p.id, date: iso(p.localDate), time: p.localTime, deviceCode: p.deviceCode, employeeId: p.employeeId, employee: e?.name ?? null, employeeCode: e?.code ?? null, device: p.deviceId ? devices.find((d) => d.id === p.deviceId)?.name ?? 'Removed machine' : null, source: p.source, state: p.state, verify: p.verify };
    }),
    nextCursor: rows.length > q.limit ? page[page.length - 1].id : null,
    total,
    counts: { all: total, unmatched },
  };
}

/** Device codes punching on a machine that belong to no employee yet, with the name on the machine */
export async function unmatchedCodes(ctx: TenantCtx) {
  const groups = await db().hrPunch.groupBy({ by: ['deviceCode'], where: { tenantId: ctx.tenantId, employeeId: null }, _count: true, _min: { punchedAt: true }, _max: { punchedAt: true }, orderBy: { _count: { deviceCode: 'desc' } }, take: 200 });
  const names = await db().hrDeviceUser.findMany({ where: { tenantId: ctx.tenantId, pin: { in: groups.map((g) => g.deviceCode) } }, select: { pin: true, name: true } });
  return {
    data: groups.map((g) => ({ deviceCode: g.deviceCode, nameOnMachine: names.find((n) => n.pin === g.deviceCode && n.name)?.name ?? null, punches: g._count, firstAt: g._min.punchedAt, lastAt: g._max.punchedAt })),
  };
}

export const LinkInput = z.object({ deviceCode: DeviceCode, employeeId: z.string().uuid() });

/** Gives a device code to an employee from the unmatched list: their punches become attendance */
export async function linkCode(ctx: TenantCtx, b: z.infer<typeof LinkInput>) {
  const e = await db().employee.findFirst({ where: { id: b.employeeId, tenantId: ctx.tenantId } });
  if (!e) throw notFound('Employee');
  if (e.deviceCode && e.deviceCode !== b.deviceCode) throw new AppError('CONFLICT', `${e.name} already has device code ${e.deviceCode}. Change it on their profile if it is wrong.`, { fields: { employeeId: 'Has another code' } });
  const holder = await db().employee.findFirst({ where: { tenantId: ctx.tenantId, deviceCode: b.deviceCode, id: { not: e.id } }, select: { name: true } });
  if (holder) throw new AppError('CONFLICT', `Device code ${b.deviceCode} belongs to ${holder.name}.`, { fields: { deviceCode: 'Already used' } });
  await db().employee.update({ where: { id: e.id }, data: { deviceCode: b.deviceCode, version: { increment: 1 } } });
  await rematchEmployee(ctx.tenantId, e.id, e.deviceCode, b.deviceCode);
  await audit({ action: 'hr.device.link', entity: 'employee', entityId: e.id, after: { deviceCode: b.deviceCode } });
  const linked = await db().hrPunch.count({ where: { tenantId: ctx.tenantId, employeeId: e.id } });
  return { employee: e.name, punches: linked };
}

export const ImportInput = z.object({
  rows: z.array(z.object({ code: z.string().max(40), at: z.string().max(40) })).min(1, 'The file has no punches').max(20_000, 'Up to 20,000 punches a file; split it into months'),
});

/** Punches from a file (eTimeTrackLite, Excel or any machine's export), already read in the browser */
export async function importPunches(ctx: TenantCtx, b: z.infer<typeof ImportInput>) {
  const r = await savePunches(ctx.tenantId, null, b.rows, 'import');
  await audit({ action: 'hr.punch.import', entity: 'hr_punch', after: r });
  return r;
}
