import { z } from 'zod';
import type { Employee, HrSettlement } from '@prisma/client';
import { db } from '../../kernel/db';
import { AppError, notFound } from '../../kernel/errors';
import type { TenantCtx } from '../../kernel/context';
import { todayIST } from '../../kernel/gst';
import { DateStr, Paise } from '../../kernel/query';
import { audit } from '../audit/service';
import { getRolePermissions } from '../access/service';
import { ensureFinance, resolveAccount } from '../finance/service';
import { JournalInput, createJournal, deleteJournal } from '../finance/books';
import { updateMember } from '../tenancy/service';
import { names } from './employees';
import { getConfig, type HrConfig } from './setup';
import { isWorkingDay, leaveInYear, leaveYear } from './time';
import { computeSlip, expenseCategory, ledger, payrollLedgers, recovered, type Line } from './payroll';

// Full and final settlement: everything due when someone leaves, on one page.
//   To pay: salary of the last month (unless a payroll already has it), unused leave, gratuity, extras
//   To take back: PF, ESI, tax and fixed deductions on that salary, notice not served, loans left, extras
// A draft is worked out live from attendance, leave and loans. Finalising keeps the lines; paying
// posts one entry to the books. When more is taken back than paid, the person pays the difference.
//
// Rules used
//   Pay by: two working days after the last day (Code on Wages 2019, s. 17(2))
//   Gratuity: 15/26 of the last month's wage for each year, after 5 years; a part over 6 months counts
//   as a year. Fixed-term staff after 1 year, by months served (Code on Social Security 2020, s. 53).
//   Wage: basic, and at least half of the gross pay (the codes' definition of wages). At most ₹20 lakh.
//   No PF or ESI on unused leave, gratuity or extras: they are taken on the salary alone.

const DAY = 86_400_000;
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(day(s).getTime() + n * DAY));
const n = (b: bigint) => Number(b);
const div = (a: bigint, b: bigint) => (a + b / 2n) / b;
const total = (lines: Line[]) => lines.reduce((s, l) => s + BigInt(l.amountPaise), 0n);
const monthName = (m: string) => day(`${m}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const plural = (x: number, w: string) => `${x} ${w}${x === 1 ? '' : 's'}`;

export const GRATUITY_CAP_PAISE = 200_000_000n;
const FIXED_TERM = ['contract', 'temporary'];

function addMonths(s: string, months: number) {
  const d = day(s);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d.getUTCDate(), last))));
}

/** Whole months from joining to the last day, both counted */
export function monthsServed(joinedOn: string, exitOn: string) {
  const end = addDays(exitOn, 1);
  let m = (Number(end.slice(0, 4)) - Number(joinedOn.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(joinedOn.slice(5, 7));
  if (addMonths(joinedOn, m) > end) m -= 1;
  return Math.max(0, m);
}

/** Gratuity for the time served; zero with the reason when it is not due */
export function gratuityFor(e: { joinedOn: string; exitOn: string; employmentType: string; daily: boolean }, wagePaise: bigint) {
  const months = monthsServed(e.joinedOn, e.exitOn);
  const fixedTerm = FIXED_TERM.includes(e.employmentType);
  if (e.employmentType === 'intern') return { due: false, amount: 0n, note: 'Not due for interns' };
  const need = fixedTerm ? 1 : 5;
  if (months < need * 12) return { due: false, amount: 0n, note: `Not due · needs ${plural(need, 'year')}` };
  // 15 days of wages for each year: a month counts as 26 days; a daily wage is already one day
  const per = (units: bigint, of: bigint) => (e.daily ? div(wagePaise * 15n * units, of) : div(wagePaise * 15n * units, 26n * of));
  const years = Math.floor(months / 12);
  let raw: bigint;
  let served: string;
  if (fixedTerm && years < 5) {
    raw = per(BigInt(months), 12n);
    served = plural(months, 'month');
  } else {
    // More than six months over counts as one more year
    const counted = years + (addDays(e.exitOn, 1) > addMonths(e.joinedOn, years * 12 + 6) ? 1 : 0);
    raw = per(BigInt(counted), 1n);
    served = plural(counted, 'year');
  }
  const amount = raw > GRATUITY_CAP_PAISE ? GRATUITY_CAP_PAISE : raw;
  return { due: true, amount, note: `${served} × 15 days${raw > GRATUITY_CAP_PAISE ? ' · limited to ₹20 lakh' : ''}` };
}

function payBy(cfg: HrConfig, holidays: Parameters<typeof isWorkingDay>[1], exitOn: string) {
  let d = exitOn;
  let left = 2;
  for (let i = 0; i < 60 && left; i++) {
    d = addDays(d, 1);
    if (isWorkingDay(cfg, holidays, d)) left -= 1;
  }
  return d;
}

const ExtraLine = z.object({ name: z.string().trim().min(1, 'Name it').max(60), amountPaise: Paise.refine((v) => v > 0, 'Enter the amount') });
export const SettlementPatch = z.object({
  version: z.number().int(),
  /** Unused leave to pay; null = as worked out */
  leaveDays: z.number().min(0, "Can't be less than 0").max(365, 'At most 365 days').refine((v) => Number.isInteger(v * 2), 'Whole or half days').nullable(),
  /** Notice days not served to take back; null = as worked out */
  noticeDays: z.number().int('Whole days').min(0, "Can't be less than 0").max(365, 'At most 365 days').nullable(),
  payGratuity: z.boolean(),
  extras: z.array(ExtraLine).max(10),
  extraDeductions: z.array(ExtraLine).max(10),
  loginOff: z.boolean(),
  itemsReturned: z.boolean(),
  notes: z.string().trim().max(500).nullable().optional(),
});

type Extra = z.infer<typeof ExtraLine>;

/** Work a draft out from what is recorded now */
async function compute(ctx: TenantCtx, s: HrSettlement, e: Employee) {
  const exitOn = iso(s.exitOn);
  const joinedOn = iso(e.joinedOn);
  const month = exitOn.slice(0, 7);
  const cfg = await getConfig(ctx);
  const year = leaveYear(cfg, exitOn);
  const [items, holidays, lookup, slips, types, actions, loans] = await Promise.all([
    db().hrSalaryItem.findMany({ where: { tenantId: ctx.tenantId, employeeId: e.id } }),
    db().holiday.findMany({ where: { tenantId: ctx.tenantId, toDate: { gte: day(`${month}-01`) }, fromDate: { lte: day(addDays(exitOn, 60)) } } }),
    names(ctx),
    db().payslip.findMany({ where: { tenantId: ctx.tenantId, employeeId: e.id }, include: { run: { select: { id: true, month: true, status: true } } } }),
    db().leaveType.findMany({ where: { tenantId: ctx.tenantId, paid: true } }),
    db().hrAction.findMany({ where: { tenantId: ctx.tenantId, employeeId: e.id, kind: { in: ['resignation', 'termination'] }, status: { in: ['accepted', 'approved'] }, onDate: { gte: day(addDays(exitOn, -365)), lte: s.exitOn } }, orderBy: { onDate: 'desc' }, take: 1 }),
    db().hrLoan.findMany({ where: { tenantId: ctx.tenantId, employeeId: e.id, status: 'active' }, orderBy: { givenOn: 'asc' } }),
  ]);
  const daily = e.payType === 'daily';
  const basic = e.basicPaise;
  const allowances = items.filter((i) => i.kind === 'allowance').reduce((sum, i) => sum + (i.calc === 'percent' ? div(basic * i.amount, 10_000n) : i.amount), 0n);
  const gross = basic + (daily ? 0n : allowances);

  const earnings: Line[] = [];
  const deductions: Line[] = [];

  // Salary of the last month, unless a payroll already has it
  const inPayroll = slips.find((p) => p.run.month === month);
  const slip = inPayroll ? null : await computeSlip(ctx, cfg, month, { ...e, exitOn: s.exitOn }, items, holidays, lookup, { loans: false });
  if (slip) {
    if (slip.grossPaise > 0n) earnings.push({ name: `Salary for ${monthName(month)}`, code: 'salary', amountPaise: n(slip.grossPaise), note: `${slip.payableDays} of ${slip.daysInMonth} days${slip.lopDays ? ` · ${slip.lopDays} loss of pay` : ''} · ${slip.earnings.map((x) => x.name).join(', ')}` });
    deductions.push(...slip.deductions.map((d) => ({ ...d, note: `On ${monthName(month).split(' ')[0]} salary only` })));
  }

  // Unused leave of the chosen types: the year's leave for the part of the year worked, less what was taken
  const paidTypes = types.filter((t) => (cfg.leaving.encashTypeIds ? cfg.leaving.encashTypeIds.includes(t.id) : t.carryForward));
  const workedFrom = joinedOn > year.from ? joinedOn : year.from;
  const share = Math.max(0, (day(exitOn).getTime() - day(workedFrom).getTime()) / DAY + 1) / ((day(year.to).getTime() - day(year.from).getTime()) / DAY + 1);
  const leaves = await leaveInYear(ctx, [e], paidTypes.map((t) => ({ ...t, daysPerYear: Number(t.daysPerYear), carryMaxDays: t.carryMaxDays == null ? null : Number(t.carryMaxDays) })), exitOn, { until: exitOn });
  const leave = paidTypes.map((t) => {
    const earned = Math.round(Number(t.daysPerYear) * share * 2) / 2;
    const { carried, used: taken } = leaves.of(e, { ...t, daysPerYear: Number(t.daysPerYear), carryMaxDays: t.carryMaxDays == null ? null : Number(t.carryMaxDays) });
    return { name: t.name, earned, carried, taken, left: Math.max(0, earned + carried - taken) };
  });
  const leaveWorked = leave.reduce((sum, l) => sum + l.left, 0);
  const leaveDays = s.leaveDays == null ? leaveWorked : Number(s.leaveDays);
  const leaveRate = daily ? basic : div(basic, 26n);
  // From the month's basic, not the rounded day rate, so paise don't drift
  const leavePaise = div(basic * BigInt(Math.round(leaveDays * 10)), daily ? 10n : 260n);
  if (leavePaise > 0n) earnings.push({ name: 'Leave encashment', code: 'leave', amountPaise: n(leavePaise), note: `${leave.map((l) => l.name).join(', ') || 'Unused leave'} · ${plural(leaveDays, 'day')} × ₹${(n(leaveRate) / 100).toFixed(2)}` });

  // Gratuity
  const wage = daily || basic * 2n >= gross ? basic : div(gross, 2n);
  const gratuity = cfg.leaving.gratuity ? gratuityFor({ joinedOn, exitOn, employmentType: e.employmentType, daily }, wage) : { due: false, amount: 0n, note: 'Switched off in HR setup' };
  if (gratuity.due && s.payGratuity) earnings.push({ name: 'Gratuity', code: 'gratuity', amountPaise: n(gratuity.amount), note: gratuity.note });

  for (const x of s.extras as unknown as Extra[]) earnings.push({ ...x, code: 'extra', manual: true });

  // Notice not served: only when the person resigned; the business ending it early takes nothing back
  const action = actions[0];
  const resigned = action?.kind === 'resignation';
  const served = action ? Math.round((day(exitOn).getTime() - action.onDate.getTime()) / DAY) : null;
  const noticeWorked = resigned && served != null ? Math.max(0, cfg.leaving.noticeDays - served) : 0;
  const noticeDays = s.noticeDays ?? noticeWorked;
  const noticeRate = daily ? basic : div(gross, 30n);
  const noticePaise = daily ? basic * BigInt(noticeDays) : div(gross * BigInt(noticeDays), 30n);
  const noticeNote = !action ? 'No resignation date recorded' : !resigned ? 'Ended by the business' : noticeWorked ? `${Math.max(0, served!)} of ${cfg.leaving.noticeDays} days served` : 'Notice served in full';
  if (noticePaise > 0n) deductions.push({ name: 'Notice not served', code: 'notice', amountPaise: n(noticePaise), note: `${plural(noticeDays, 'day')} × ₹${(n(noticeRate) / 100).toFixed(2)}` });

  // Everything still owed on loans and advances
  for (const l of loans) {
    const left = l.amountPaise - (await recovered(ctx, l.id));
    if (left > 0n) deductions.push({ name: l.title, code: 'loan', loanId: l.id, amountPaise: n(left), note: 'All that is left' });
  }
  for (const x of s.extraDeductions as unknown as Extra[]) deductions.push({ ...x, code: 'other', manual: true });

  const employer = slip?.employer ?? [];
  const months = monthsServed(joinedOn, exitOn);
  const before = addMonths(`${month}-01`, -1).slice(0, 7);
  const cfgPayBy = payBy(cfg, holidays, exitOn);
  const alerts = [
    ...slips.filter((p) => p.status === 'unpaid' && p.netPaise > 0n).map((p) => ({ text: `${monthName(p.run.month)} salary is in payroll and not paid yet.`, href: `/app/m/hr/payroll/${p.run.id}` })),
    ...(joinedOn < `${month}-01` && !slips.some((p) => p.run.month === before) ? [{ text: `${monthName(before)} has no payslip for this person. Run that payroll first if their salary is due.`, href: '/app/m/hr/payroll' }] : []),
  ];
  const grossPaise = total(earnings);
  const deductionsPaise = total(deductions);
  return {
    earnings, deductions, employer, grossPaise, deductionsPaise, netPaise: grossPaise - deductionsPaise, employerPaise: total(employer),
    salaryIncluded: !!slip, overtimeIds: slip?.overtimeIds ?? [],
    details: {
      payBy: cfgPayBy, monthsServed: months, alerts,
      salary: slip ? { month, lines: slip.earnings, daysInMonth: slip.daysInMonth, payableDays: slip.payableDays, lopDays: slip.lopDays } : { month, inPayroll: { runId: inPayroll!.run.id, status: inPayroll!.status }, lines: [] },
      /** amount = base × days ÷ per */
      leave: { types: leave, worked: leaveWorked, ratePaise: n(leaveRate), basePaise: n(basic), per: daily ? 1 : 26 },
      gratuity: { due: gratuity.due, amountPaise: n(gratuity.amount), note: gratuity.note },
      notice: { worked: noticeWorked, ratePaise: n(noticeRate), basePaise: n(daily ? basic : gross), per: daily ? 1 : 30, note: noticeNote },
      reason: e.exitReason,
      employee: { name: e.name, code: e.code, designation: e.designationId ? lookup.desig.get(e.designationId) ?? null : null, department: e.departmentId ? lookup.dept.get(e.departmentId) ?? null : null, joinedOn, pan: e.pan, uan: e.uan, bank: e.bank },
    },
  };
}

async function find(ctx: TenantCtx, id: string) {
  const s = await db().hrSettlement.findFirst({ where: { id, tenantId: ctx.tenantId } });
  if (!s) throw notFound('Settlement');
  return s;
}
const employeeOf = (s: HrSettlement) => db().employee.findUniqueOrThrow({ where: { id: s.employeeId } });
const mayChangeLogins = async (ctx: TenantCtx) => (await getRolePermissions(ctx.roleId)).has('tenant.member.edit');

export async function getSettlement(ctx: TenantCtx, id: string) {
  const s = await find(ctx, id);
  const e = await employeeOf(s);
  const [live, accounts, member, t, logins] = await Promise.all([
    s.status === 'draft' ? compute(ctx, s, e) : null,
    s.accountId ? ensureFinance(ctx) : [],
    e.memberId ? db().tenantMember.findUnique({ where: { id: e.memberId }, include: { role: { select: { key: true } } } }) : null,
    db().tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { name: true } }),
    mayChangeLogins(ctx),
  ]);
  const { overtimeIds: _o, ...now } = live ?? { overtimeIds: [] };
  return {
    ...s, leaveDays: s.leaveDays == null ? null : Number(s.leaveDays), ...now,
    account: accounts.find((a) => a.id === s.accountId)?.name ?? null,
    company: { name: t.name },
    /** The login this can switch off: not the owner's, not your own */
    login: member && member.role.key !== 'owner' && member.userId !== ctx.userId ? { active: member.status === 'active', canChange: logins } : null,
  };
}

/** People leaving or gone in the last six months, with or without a settlement, and every settlement made. One row per person: id is the employee */
export async function listSettlements(ctx: TenantCtx) {
  const since = day(addDays(todayIST(), -183));
  const [rows, leaving, cfg, holidays] = await Promise.all([
    db().hrSettlement.findMany({ where: { tenantId: ctx.tenantId } }),
    db().employee.findMany({ where: { tenantId: ctx.tenantId, exitOn: { not: null } } }),
    getConfig(ctx),
    db().holiday.findMany({ where: { tenantId: ctx.tenantId, toDate: { gte: since } } }),
  ]);
  const data = [];
  for (const s of rows) {
    const e = leaving.find((x) => x.id === s.employeeId) ?? (await employeeOf(s));
    const net = s.status === 'draft' ? (await compute(ctx, s, e)).netPaise : s.netPaise;
    data.push({ id: e.id, settlementId: s.id as string | null, employee: e.name, employeeCode: e.code, exitOn: iso(s.exitOn), payBy: payBy(cfg, holidays, iso(s.exitOn)), status: s.status, netPaise: net as bigint | null, paidOn: s.paidOn ? iso(s.paidOn) : null });
  }
  for (const e of leaving) {
    if (rows.some((s) => s.employeeId === e.id) || e.exitOn! < since) continue;
    data.push({ id: e.id, settlementId: null, employee: e.name, employeeCode: e.code, exitOn: iso(e.exitOn!), payBy: payBy(cfg, holidays, iso(e.exitOn!)), status: 'not_started', netPaise: null, paidOn: null });
  }
  data.sort((a, b) => (a.exitOn < b.exitOn ? 1 : -1));
  const counts: Record<string, number> = {};
  for (const r of data) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { data, counts };
}

export const StartInput = z.object({ employeeId: z.string().uuid({ message: 'Choose the employee' }) });
/** Open the settlement of someone who is leaving; the same one if it is already there */
export async function startSettlement(ctx: TenantCtx, b: z.infer<typeof StartInput>) {
  const e = await db().employee.findFirst({ where: { id: b.employeeId, tenantId: ctx.tenantId } });
  if (!e) throw notFound('Employee');
  const have = await db().hrSettlement.findUnique({ where: { employeeId: e.id } });
  if (have) return getSettlement(ctx, have.id);
  if (!e.exitOn) throw new AppError('CONFLICT', `Set ${e.name}'s last working day first: Mark as leaving on their page.`);
  if (e.basicPaise <= 0n) throw new AppError('CONFLICT', `Set ${e.name}'s salary first, in Payroll › Salary structure.`);
  const s = await db().hrSettlement.create({
    data: { tenantId: ctx.tenantId, employeeId: e.id, number: `FNF/${e.code}`, exitOn: e.exitOn, loginOff: !!e.memberId && (await mayChangeLogins(ctx)), createdBy: ctx.userId },
  });
  await audit({ action: 'hr.settlement.create', entity: 'hr_settlement', entityId: s.id, after: { employee: e.name, exitOn: iso(e.exitOn) } });
  return getSettlement(ctx, s.id);
}

const stale = () => new AppError('VERSION_CONFLICT', 'This settlement was changed by someone else. Reload and try again.');
/** Move it on only from the state it was read in, so two people can't pay it twice */
async function step(s: HrSettlement, data: object) {
  const { count } = await db().hrSettlement.updateMany({ where: { id: s.id, version: s.version, status: s.status }, data: { ...data, version: { increment: 1 } } });
  if (!count) throw stale();
}

export async function updateSettlement(ctx: TenantCtx, id: string, b: z.infer<typeof SettlementPatch>) {
  const s = await find(ctx, id);
  if (s.status !== 'draft') throw new AppError('CONFLICT', 'Reopen the settlement to change it.');
  if (s.version !== b.version) throw stale();
  if (b.loginOff && !s.loginOff && !(await mayChangeLogins(ctx))) throw new AppError('PERMISSION_DENIED', 'You do not have permission to switch off logins.');
  const { version: _v, notes, ...rest } = b;
  await step(s, { ...rest, notes: notes || null });
  // Only what changed; "worked out" is what an empty number means
  const was = { leaveDays: s.leaveDays == null ? 'worked out' : Number(s.leaveDays), noticeDays: s.noticeDays ?? 'worked out', payGratuity: s.payGratuity };
  const now = { leaveDays: b.leaveDays ?? 'worked out', noticeDays: b.noticeDays ?? 'worked out', payGratuity: b.payGratuity };
  const changed = (Object.keys(now) as (keyof typeof now)[]).filter((k) => was[k] !== now[k]);
  const only = (o: typeof now | typeof was) => Object.fromEntries(changed.map((k) => [k, o[k]]));
  await audit({ action: 'hr.settlement.edit', entity: 'hr_settlement', entityId: id, before: only(was), after: only(now) });
  return getSettlement(ctx, id);
}

export async function deleteSettlement(ctx: TenantCtx, id: string) {
  const s = await find(ctx, id);
  if (s.status !== 'draft') throw new AppError('CONFLICT', 'Reopen the settlement before deleting it.');
  await db().hrSettlement.delete({ where: { id } });
  await audit({ action: 'hr.settlement.delete', entity: 'hr_settlement', entityId: id, before: { number: s.number } });
}

/** Keep the numbers as they are now; the statement can be shared and paid */
export async function finaliseSettlement(ctx: TenantCtx, id: string) {
  const s = await find(ctx, id);
  if (s.status !== 'draft') throw new AppError('CONFLICT', 'This settlement is already final.');
  const exitOn = iso(s.exitOn);
  if (exitOn > todayIST()) throw new AppError('CONFLICT', 'Finalise on or after the last working day: attendance till then can still change.');
  const e = await employeeOf(s);
  const { overtimeIds, details, ...c } = await compute(ctx, s, e);
  await step(s, { ...c, earnings: c.earnings as unknown as object, deductions: c.deductions as unknown as object, employer: c.employer as unknown as object, details: { ...details, alerts: [] } as unknown as object, status: 'final', finalisedAt: new Date() });
  if (overtimeIds.length) await db().hrOvertime.updateMany({ where: { id: { in: overtimeIds } }, data: { payslipId: id } });
  await audit({ action: 'hr.settlement.finalise', entity: 'hr_settlement', entityId: id, after: { netPaise: c.netPaise } });
  if (s.loginOff && exitOn < todayIST()) await switchOffLogin(ctx, id);
  return getSettlement(ctx, id);
}

export async function reopenSettlement(ctx: TenantCtx, id: string) {
  const s = await find(ctx, id);
  if (s.status !== 'final') throw new AppError('CONFLICT', s.status === 'paid' ? 'Undo the payment first.' : 'This settlement is already a draft.');
  await step(s, { status: 'draft', finalisedAt: null, salaryIncluded: false, earnings: [], deductions: [], employer: [], grossPaise: 0n, deductionsPaise: 0n, netPaise: 0n, employerPaise: 0n });
  await db().hrOvertime.updateMany({ where: { tenantId: ctx.tenantId, payslipId: id }, data: { payslipId: null } });
  await audit({ action: 'hr.settlement.reopen', entity: 'hr_settlement', entityId: id });
  return getSettlement(ctx, id);
}

export const SettlementPay = z.object({ paidOn: DateStr, accountId: z.string().uuid({ message: 'Choose the account' }).optional().nullable() });

/** Money goes out to the person, or comes in when they owe the business; one entry in the books */
export async function paySettlement(ctx: TenantCtx, id: string, b: z.infer<typeof SettlementPay>) {
  const s = await find(ctx, id);
  if (s.status !== 'final') throw new AppError('CONFLICT', s.status === 'paid' ? 'This settlement is already paid.' : 'Finalise the settlement before paying it.');
  if (b.paidOn > todayIST()) throw new AppError('VALIDATION_FAILED', "The date can't be in the future.", { fields: { paidOn: 'In the future' } });
  if (b.paidOn < iso(s.exitOn)) throw new AppError('VALIDATION_FAILED', 'The date must be on or after the last working day.', { fields: { paidOn: 'Before the last day' } });
  if (s.netPaise !== 0n && !b.accountId) throw new AppError('VALIDATION_FAILED', 'Choose the account.', { fields: { accountId: 'Choose the account' } });
  const accountId = s.netPaise === 0n ? null : await resolveAccount(ctx, b.accountId, 'bank');
  const earnings = s.earnings as unknown as Line[];
  const deductions = s.deductions as unknown as Line[];
  const employer = s.employer as unknown as Line[];
  const of = (lines: Line[], ...codes: string[]) => n(total(lines.filter((l) => codes.includes(l.code ?? ''))));
  const gratuity = of(earnings, 'gratuity');
  const L = await payrollLedgers(ctx);
  const dr = (ledgerKey: string, debitPaise: number, description: string) => ({ ledgerKey, debitPaise, creditPaise: 0, description });
  const cr = (ledgerKey: string, creditPaise: number, description: string) => ({ ledgerKey, debitPaise: 0, creditPaise, description });
  const net = n(s.netPaise);
  const notice = of(deductions, 'notice');
  const lines = [
    dr('exp:Salaries & wages', n(s.grossPaise) - gratuity, 'Salary, leave encashment and other pay'),
    ...(gratuity ? [dr(await expenseCategory(ctx, 'Gratuity'), gratuity, 'Gratuity')] : []),
    dr('exp:Employer PF & ESI', n(s.employerPaise), "Employer's PF and ESI"),
    cr(L.pf, of(deductions, 'pf') + of(employer, 'pf'), 'PF to deposit'),
    cr(L.esi, of(deductions, 'esi') + of(employer, 'esi'), 'ESI to deposit'),
    cr(L.pt, of(deductions, 'pt'), 'Professional tax to pay'),
    cr(L.advances, of(deductions, 'loan'), 'Loans and advances taken back'),
    cr(L.other, of(deductions, 'other'), 'Other deductions'),
    ...(notice ? [cr(await ledger(ctx, 'Notice pay recovered', 'income'), notice, 'Notice not served')] : []),
    ...(net > 0 ? [cr(`cash:${accountId}`, net, 'Paid to the employee')] : net < 0 ? [dr(`cash:${accountId}`, -net, 'Received from the employee')] : []),
  ].filter((l) => l.debitPaise || l.creditPaise);
  const name = (s.details as { employee?: { name?: string } } | null)?.employee?.name ?? 'employee';
  const j = lines.length ? await createJournal(ctx, JournalInput.parse({ journalOn: b.paidOn, narration: `Full and final settlement of ${name}`, reference: s.number, lines })) : null;
  await step(s, { status: 'paid', paidOn: day(b.paidOn), accountId, journalId: j?.id ?? null });
  await db().hrLoan.updateMany({ where: { id: { in: loanIds(deductions) } }, data: { status: 'closed' } });
  await audit({ action: 'hr.settlement.pay', entity: 'hr_settlement', entityId: id, after: { netPaise: s.netPaise, journal: j?.number } });
  return getSettlement(ctx, id);
}
const loanIds = (lines: Line[]) => lines.map((d) => d.loanId).filter((x): x is string => !!x);

export async function undoSettlementPayment(ctx: TenantCtx, id: string) {
  const s = await find(ctx, id);
  if (s.status !== 'paid') throw new AppError('CONFLICT', 'This settlement is not paid.');
  await step(s, { status: 'final', paidOn: null, accountId: null, journalId: null });
  if (s.journalId) await deleteJournal(ctx, s.journalId);
  await db().hrLoan.updateMany({ where: { id: { in: loanIds(s.deductions as unknown as Line[]) } }, data: { status: 'active' } });
  await audit({ action: 'hr.settlement.unpay', entity: 'hr_settlement', entityId: id });
  return getSettlement(ctx, id);
}

/** After the last day: the person can no longer sign in to this business. The owner's and your own login are left alone */
export async function switchOffLogin(ctx: Pick<TenantCtx, 'tenantId'> & { userId?: string }, settlementId: string) {
  const s = await db().hrSettlement.findFirstOrThrow({ where: { id: settlementId, tenantId: ctx.tenantId } });
  const e = await employeeOf(s);
  const m = e.memberId ? await db().tenantMember.findFirst({ where: { id: e.memberId, tenantId: ctx.tenantId }, include: { role: { select: { key: true } } } }) : null;
  if (m && m.status === 'active' && m.role.key !== 'owner' && m.userId !== ctx.userId) await updateMember(ctx as TenantCtx, m.id, { status: 'deactivated', version: m.version });
  await db().hrSettlement.update({ where: { id: s.id }, data: { loginOffAt: new Date() } });
}
