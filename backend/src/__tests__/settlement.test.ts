import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import { dateOnly, todayIST } from '../kernel/gst';
import { MODULE_KEYS } from '../contracts/modules';
import * as setupHr from '../modules/hr/setup';
import * as emp from '../modules/hr/employees';
import * as pay from '../modules/hr/payroll';
import * as fnf from '../modules/hr/settlement';
import * as fin from '../modules/finance/service';
import { payrollRegister } from '../modules/reports/more';

// Someone leaves: what they are owed, what is taken back, and what reaches the books. One test per story.

// The test business lives inside a rolled-back transaction the entitlement cache can't see
vi.mock('../modules/licensing/entitlements', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../modules/licensing/entitlements')>()),
  getEntitlements: async () => ({ modules: Object.fromEntries(MODULE_KEYS.map((k) => [k, { status: 'active', tier: 'full' }])), limits: { users: 10, invoicesPerMonth: null } }),
}));

class Rollback extends Error {}
const story = (fn: () => Promise<void>) => async () => {
  try {
    await withPlatform(async () => { await fn(); throw new Rollback(); }, { kind: 'platform' }, { timeoutMs: 120_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
};
afterAll(() => prisma.$disconnect());

const today = todayIST();
const day = (n: number) => new Date(dateOnly(today).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const D = (s: string) => new Date(`${s}T00:00:00Z`);

async function office() {
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const owner = await db().user.create({ data: { name: 'Owner', email: `fs-${n}@example.test`, mobile: `+917${n}` } });
  const other = await db().user.create({ data: { name: 'Staff', email: `fso-${n}@example.test`, mobile: `+918${n}` } });
  const tenant = await db().tenant.create({ data: { name: `Settle ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09' } });
  const roles = await prisma.role.findMany({ where: { tenantId: null }, select: { id: true, key: true } });
  const roleId = roles.find((r) => r.key === 'owner')!.id;
  const m = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, roleId, status: 'active' } });
  const staff = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: other.id, roleId: roles.find((r) => r.key !== 'owner')!.id, status: 'active' } });
  const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: owner.id, memberId: m.id, roleId, sessionId: randomUUID(), branchIds: [], scope: 'all' };
  await setupHr.ensureHr(ctx);
  const bank = (await fin.ensureFinance(ctx)).find((a) => a.kind === 'bank')!;
  /** Basic 15,000 + HRA 20%, with PF */
  const person = async (over: Record<string, unknown> = {}, salary: Record<string, unknown> = {}) => {
    const e = await emp.createEmployee(ctx, emp.EmployeeInput.parse({ name: 'Anil Mehta', joinedOn: '2022-11-01', ...over }));
    await emp.setSalary(ctx, e.id, emp.SalaryInput.parse({ basicPaise: 1_500_000, pf: true, items: [{ kind: 'allowance', name: 'HRA', calc: 'percent', amount: 2000 }], ...salary }));
    return e.id;
  };
  const leave = (id: string, exitOn: string) => emp.exitEmployee(ctx, id, emp.ExitInput.parse({ exitOn, exitReason: 'Resigned' }));
  const resigned = (employeeId: string, onDate: string, effectiveOn: string) => db().hrAction.create({ data: { tenantId: ctx.tenantId, employeeId, kind: 'resignation', onDate: D(onDate), effectiveOn: D(effectiveOn), status: 'accepted' } });
  return { ctx, bank, staff, person, leave, resigned };
}
type S = Awaited<ReturnType<typeof fnf.getSettlement>>;
const line = (s: S, side: 'earnings' | 'deductions', code: string) => (s[side] as unknown as pay.Line[]).filter((l) => l.code === code).reduce((t, l) => t + l.amountPaise, 0);
const patch = (s: S, over: Partial<Parameters<typeof fnf.updateSettlement>[2]> = {}) => ({ version: s.version, leaveDays: s.leaveDays, noticeDays: s.noticeDays, payGratuity: s.payGratuity, extras: [], extraDeductions: [], loginOff: s.loginOff, itemsReturned: s.itemsReturned, ...over });
const journal = async (id: string) => (await db().journal.findUniqueOrThrow({ where: { id }, include: { lines: true } })).lines;

describe('gratuity', () => {
  const g = (joinedOn: string, exitOn: string, employmentType = 'full_time', wage = 2_600_000n, daily = false) => fnf.gratuityFor({ joinedOn, exitOn, employmentType, daily }, wage);
  it('starts at five years, and a part over six months counts as a year', () => {
    expect(g('2021-11-01', '2026-10-30')).toMatchObject({ due: false, amount: 0n });
    expect(g('2021-11-01', '2026-10-31').amount).toBe(7_500_000n); // 5 × 15 × ₹1,000
    expect(g('2020-05-01', '2026-10-31').amount).toBe(9_000_000n); // exactly six months over: 6 years
    expect(g('2020-04-30', '2026-10-31').amount).toBe(10_500_000n); // a day more: 7 years
  });
  it('stops at ₹20 lakh; contract staff get it after a year; interns never', () => {
    expect(g('1990-01-01', '2026-10-31', 'full_time', 26_000_000n).amount).toBe(fnf.GRATUITY_CAP_PAISE);
    expect(g('2025-05-01', '2026-10-31', 'contract').amount).toBe(2_250_000n); // 18 months
    expect(g('2025-12-01', '2026-10-31', 'contract').due).toBe(false);
    expect(g('2015-01-01', '2026-10-31', 'intern').due).toBe(false);
  });
  it('a daily wage is already one day', () => {
    expect(g('2021-11-01', '2026-10-31', 'full_time', 60_000n, true).amount).toBe(4_500_000n); // 5 × 15 × ₹600
  });
});

describe('full and final settlement', () => {
  it('last salary, unused leave, short notice and a loan come together, and reach the books in one entry', story(async () => {
    const { ctx, bank, person, leave, resigned } = await office();
    const id = await person();
    const loan = await pay.createLoan(ctx, pay.LoanInput.parse({ employeeId: id, title: 'Advance', amountPaise: 300_000, emiPaise: 100_000, givenOn: '2026-10-01', startsMonth: '2026-12' }));
    await resigned(id, '2026-10-06', '2026-10-31');
    await leave(id, '2026-10-31');
    let s = await fnf.startSettlement(ctx, { employeeId: id });
    expect(line(s, 'earnings', 'salary')).toBe(1_800_000);
    // 15 a year from January to October = 12.5 days, at basic ÷ 26
    expect(line(s, 'earnings', 'leave')).toBe(721_154);
    expect(line(s, 'earnings', 'gratuity')).toBe(0);
    expect(line(s, 'deductions', 'pf')).toBe(180_000);
    expect(line(s, 'deductions', 'notice')).toBe(300_000); // 25 of 30 days served
    expect(line(s, 'deductions', 'loan')).toBe(300_000);
    expect(s.netPaise).toBe(1_800_000n + 721_154n - 780_000n);
    s = await fnf.updateSettlement(ctx, s.id, patch(s, { noticeDays: 0, extras: [{ name: 'Bonus', amountPaise: 100_000 }] }));
    expect(line(s, 'deductions', 'notice')).toBe(0);
    await expect(fnf.paySettlement(ctx, s.id, { paidOn: '2026-11-02', accountId: bank.id })).rejects.toThrow('Finalise');
    s = await fnf.finaliseSettlement(ctx, s.id);
    s = await fnf.paySettlement(ctx, s.id, { paidOn: '2026-11-02', accountId: bank.id });
    expect(s.status).toBe('paid');
    const lines = await journal(s.journalId!);
    expect(lines.reduce((t, l) => t + l.debitPaise - l.creditPaise, 0n)).toBe(0n);
    expect(lines.find((l) => l.ledgerKey === `cash:${bank.id}`)!.creditPaise).toBe(s.netPaise);
    expect(lines.find((l) => l.ledgerKey === 'exp:Salaries & wages')!.debitPaise).toBe(2_621_154n);
    expect((await db().hrLoan.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe('closed');
    await expect(fnf.paySettlement(ctx, s.id, { paidOn: '2026-11-02', accountId: bank.id })).rejects.toThrow('already paid');
    // Undo: the entry goes, the loan is owed again, and the numbers can be changed
    s = await fnf.undoSettlementPayment(ctx, s.id);
    expect(s.status).toBe('final');
    expect(await db().journal.count({ where: { tenantId: ctx.tenantId, reference: s.number } })).toBe(0);
    expect((await db().hrLoan.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe('active');
    s = await fnf.reopenSettlement(ctx, s.id);
    expect(line(s, 'deductions', 'loan')).toBe(300_000);
  }));

  it('the last month is paid once: in payroll or in the settlement, never both', story(async () => {
    const { ctx, person, leave } = await office();
    const a = await person();
    const b = await person({ name: 'Bina Shah' });
    const run = await pay.createRun(ctx, pay.RunInput.parse({ month: '2026-10', payDate: '2026-11-01' }));
    await leave(a, '2026-10-31');
    const s = await fnf.startSettlement(ctx, { employeeId: a });
    // Already on an October payslip: left out, and the page says that salary is still to be paid
    expect(line(s, 'earnings', 'salary')).toBe(0);
    expect(s.details).toMatchObject({ salary: { inPayroll: { runId: run.id } } });
    expect((s.details as { alerts: unknown[] }).alerts.length).toBeGreaterThan(0);
    // Worked out again, payroll leaves them to the settlement
    const again = await pay.recalculate(ctx, run.id);
    expect(again.payslips.map((p) => p.employeeId)).toEqual([b]);
    const now = await fnf.finaliseSettlement(ctx, s.id);
    expect(line(now, 'earnings', 'salary')).toBe(1_800_000);
    // The month's register still has both, so PF is deposited for the one who left
    const register = await payrollRegister(ctx, '2026-10');
    expect(register.data.map((r) => [r.name, r.grossPaise, r.pfPaise, r.settlement])).toEqual([['Anil Mehta', 1_800_000, 180_000, true], ['Bina Shah', 1_800_000, 180_000, false]]);
    expect((await pay.recalculate(ctx, run.id)).payslips).toHaveLength(1);
  }));

  it('owing more than is due: the person pays the difference into an account', story(async () => {
    const { ctx, bank, person, leave } = await office();
    const id = await person();
    await pay.createLoan(ctx, pay.LoanInput.parse({ employeeId: id, title: 'Bike loan', amountPaise: 5_000_000, emiPaise: 500_000, givenOn: '2026-10-01', startsMonth: '2026-12' }));
    await leave(id, '2026-10-31');
    let s = await fnf.startSettlement(ctx, { employeeId: id });
    expect(s.netPaise).toBeLessThan(0n);
    s = await fnf.finaliseSettlement(ctx, s.id);
    s = await fnf.paySettlement(ctx, s.id, { paidOn: '2026-11-03', accountId: bank.id });
    const lines = await journal(s.journalId!);
    expect(lines.find((l) => l.ledgerKey === `cash:${bank.id}`)!.debitPaise).toBe(-s.netPaise);
    expect(lines.reduce((t, l) => t + l.debitPaise - l.creditPaise, 0n)).toBe(0n);
  }));

  it('five years earn gratuity, on its own line in the books; it can be left out', story(async () => {
    const { ctx, bank, person, leave } = await office();
    const id = await person({ joinedOn: '2020-11-01' });
    await leave(id, '2026-10-31');
    let s = await fnf.startSettlement(ctx, { employeeId: id });
    expect(line(s, 'earnings', 'gratuity')).toBe(5_192_308); // 15,000 × 15/26 × 6
    s = await fnf.updateSettlement(ctx, s.id, patch(s, { payGratuity: false }));
    expect(line(s, 'earnings', 'gratuity')).toBe(0);
    s = await fnf.updateSettlement(ctx, s.id, patch(s, { payGratuity: true }));
    s = await fnf.paySettlement(ctx, (await fnf.finaliseSettlement(ctx, s.id)).id, { paidOn: '2026-11-02', accountId: bank.id });
    expect((await journal(s.journalId!)).find((l) => l.ledgerKey === 'exp:Gratuity')!.debitPaise).toBe(5_192_308n);
  }));

  it('a termination takes no notice pay back, and a daily wage counts the days worked', story(async () => {
    const { ctx, person, leave } = await office();
    const id = await person({ name: 'Raju', joinedOn: '2026-05-01' }, { basicPaise: 60_000, payType: 'daily', pf: false, items: [] });
    for (const d of ['2026-10-01', '2026-10-05', '2026-10-06']) await db().attendance.create({ data: { tenantId: ctx.tenantId, employeeId: id, date: D(d), status: 'present' } });
    await db().hrAction.create({ data: { tenantId: ctx.tenantId, employeeId: id, kind: 'termination', onDate: D('2026-10-06'), effectiveOn: D('2026-10-06'), status: 'approved', typeName: 'Absence' } });
    await leave(id, '2026-10-06');
    const s = await fnf.startSettlement(ctx, { employeeId: id });
    expect(line(s, 'earnings', 'salary')).toBe(180_000);
    expect(line(s, 'deductions', 'notice')).toBe(0);
  }));

  it('a new last day moves the draft; staying removes it; a final one stands', story(async () => {
    const { ctx, person, leave } = await office();
    const id = await person();
    await expect(fnf.startSettlement(ctx, { employeeId: id })).rejects.toThrow('last working day');
    await leave(id, '2026-10-31');
    const s = await fnf.startSettlement(ctx, { employeeId: id });
    expect((await fnf.startSettlement(ctx, { employeeId: id })).id).toBe(s.id);
    await leave(id, '2026-10-15');
    expect((await fnf.getSettlement(ctx, s.id)).exitOn.toISOString().slice(0, 10)).toBe('2026-10-15');
    await emp.rejoinEmployee(ctx, id);
    await expect(fnf.getSettlement(ctx, s.id)).rejects.toThrow();
    await leave(id, '2026-10-31');
    const again = await fnf.startSettlement(ctx, { employeeId: id });
    await fnf.finaliseSettlement(ctx, again.id);
    await expect(emp.rejoinEmployee(ctx, id)).rejects.toThrow('Reopen it first');
    await expect(emp.deleteEmployee(ctx, id)).rejects.toThrow('settlement');
  }));

  it('waits for the last day; the login goes off only after it', story(async () => {
    const { ctx, staff, person, leave } = await office();
    const id = await person({ memberId: staff.id });
    await leave(id, day(5));
    const s = await fnf.startSettlement(ctx, { employeeId: id });
    expect(s.loginOff).toBe(true);
    await expect(fnf.finaliseSettlement(ctx, s.id)).rejects.toThrow('last working day');
    const login = async () => (await db().tenantMember.findUniqueOrThrow({ where: { id: staff.id } })).status;
    await leave(id, today);
    await fnf.finaliseSettlement(ctx, s.id);
    expect(await login()).toBe('active');
    await fnf.reopenSettlement(ctx, s.id);
    await leave(id, day(-1));
    await fnf.finaliseSettlement(ctx, s.id);
    expect(await login()).toBe('deactivated');
    const list = await fnf.listSettlements(ctx);
    expect(list.data).toMatchObject([{ id, settlementId: s.id, status: 'final' }]);
  }));

  it('two people changing it at once: the second is told to reload', story(async () => {
    const { ctx, person, leave } = await office();
    const id = await person();
    await leave(id, '2026-10-31');
    const s = await fnf.startSettlement(ctx, { employeeId: id });
    await fnf.updateSettlement(ctx, s.id, patch(s));
    await expect(fnf.updateSettlement(ctx, s.id, patch(s))).rejects.toThrow('changed by someone else');
  }));
});
