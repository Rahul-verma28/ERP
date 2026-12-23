import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import { dateOnly, todayIST } from '../kernel/gst';
import { MODULE_KEYS } from '../contracts/modules';
import * as billing from '../modules/billing/service';
import { invoiceFromOrder } from '../modules/billing/orders';
import { createCreditNote } from '../modules/billing/creditNotes';
import { postDocumentStock } from '../modules/inventory/engine';
import * as purchase from '../modules/purchase/service';
import * as inventory from '../modules/inventory/service';
import * as pos from '../modules/pos/service';
import * as setupHr from '../modules/hr/setup';
import * as emp from '../modules/hr/employees';
import * as pay from '../modules/hr/payroll';
import * as time from '../modules/hr/time';
import * as fin from '../modules/finance/service';
import * as bk from '../modules/bookings/service';
import * as tasks from '../modules/tasks/service';
import * as sp from '../modules/support/service';
import * as crm from '../modules/crm/pipeline';

// What really happens in a business when things do not go straight: a draft is thrown away, a bill is
// cancelled, goods come back twice, two people press Save at once. One test per story.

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
const DAY = 86_400_000;
const day = (n: number) => new Date(dateOnly(today).getTime() + n * DAY).toISOString().slice(0, 10);

async function shop() {
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const owner = await db().user.create({ data: { name: 'Owner', email: `ms-${n}@example.test`, mobile: `+917${n}` } });
  const other = await db().user.create({ data: { name: 'Other', email: `mso-${n}@example.test`, mobile: `+918${n}` } });
  const tenant = await db().tenant.create({ data: { name: `Story ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09', gstin: '09AAACS1234F1Z5' } });
  const roleId = (await prisma.role.findFirstOrThrow({ where: { key: 'owner', tenantId: null }, select: { id: true } })).id;
  const m = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, roleId, status: 'active' } });
  const m2 = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: other.id, roleId, status: 'active' } });
  const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: owner.id, memberId: m.id, roleId, sessionId: randomUUID(), branchIds: [], scope: 'all' };
  const otherCtx: TenantCtx = { ...ctx, userId: other.id, memberId: m2.id };
  const customer = await db().contact.create({ data: { tenantId: tenant.id, type: 'customer', name: 'Sharma Traders', phone: '9811000000', stateCode: '09' } });
  const item = (data: Record<string, unknown>) => db().item.create({ data: { tenantId: tenant.id, unit: 'pcs', pricePaise: 10_000n, gstRateBp: 1800, ...data } as never });
  return { t: tenant.id, ctx, otherCtx, customer, item };
}
const line = (itemId: string, quantity: number, over: Record<string, unknown> = {}) => ({ itemId, quantity, unitPricePaise: 10_000, discountPaise: 0, gstRateBp: 1800, ...over });
const stockOf = async (itemId: string) => Number((await db().stockBalance.aggregate({ where: { itemId }, _sum: { quantity: true } }))._sum.quantity ?? 0);
const base = { reverseCharge: false, chargesPaise: 0, chargesGstBp: 0, roundOff: false };

describe('sales', () => {
  it('an invoice from a quotation has the same total, and free goods', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const q = await billing.createDocument(ctx, 'quotation', { contactId: customer.id, roundOff: true, lines: [line(fan.id, 3, { unitPricePaise: 3_333, freeQuantity: 1 })] });
    expect(q.roundOffPaise).not.toBe(0n);
    const inv = await billing.convertQuotation(ctx, q.id);
    expect(inv.totalPaise).toBe(q.totalPaise);
    expect(Number(inv.lines[0].freeQuantity)).toBe(1);
  }));

  it('throwing away the draft, or cancelling the invoice, opens the quotation again', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const q = await billing.createDocument(ctx, 'quotation', { contactId: customer.id, lines: [line(fan.id, 1)] });
    const first = await billing.convertQuotation(ctx, q.id);
    await billing.deleteDraft(ctx, first.id, 'invoice');
    expect((await billing.getDocument(ctx, q.id, 'quotation')).status).toBe('accepted');
    const second = await billing.convertQuotation(ctx, q.id);
    await billing.issueInvoice(ctx, second.id);
    await billing.cancelInvoice(ctx, second.id, 'Wrong customer');
    expect((await billing.getDocument(ctx, q.id, 'quotation')).status).toBe('accepted');
  }));

  it('an order rounded to the rupee is billed in full at the same total', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const o = await billing.createDocument(ctx, 'sales_order', { contactId: customer.id, roundOff: true, lines: [line(fan.id, 3, { unitPricePaise: 3_333 })] });
    const inv = await invoiceFromOrder(ctx, o.id, { lines: [{ sourceLineId: o.lines[0].id, quantity: 3 }] });
    expect(inv.totalPaise).toBe(o.totalPaise);
  }));

  it('a payment cannot be dated in the future', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const inv = await billing.createDocument(ctx, 'invoice', { contactId: customer.id, lines: [line(fan.id, 1)] }, { issue: true });
    await expect(billing.recordPayment(ctx, inv.id, { amountPaise: 100, method: 'cash', paidOn: day(3) })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  }));

  it('goods returned in two parts go back to the batches they came from', story(async () => {
    const { ctx, customer, item } = await shop();
    const syrup = await item({ name: 'Syrup', tracking: 'batch' });
    const main = (await inventory.listLocations(ctx)).data[0];
    await inventory.postEntry(ctx, { kind: 'opening', locationId: main.id, date: today, lines: [
      { itemId: syrup.id, quantity: 2, ratePaise: 5_000, batchNo: 'B1', expiryDate: day(20) },
      { itemId: syrup.id, quantity: 5, ratePaise: 5_000, batchNo: 'B2', expiryDate: day(200) },
    ] });
    const inv = await billing.createDocument(ctx, 'invoice', { contactId: customer.id, lines: [line(syrup.id, 5)] }, { issue: true });
    await postDocumentStock(ctx, inv.id);
    // 2 went from B1 and 3 from B2; they come back as 2 and then 2
    for (let i = 0; i < 2; i++) await createCreditNote(ctx, inv.id, { type: 'return', reason: 'not_needed', lines: [{ sourceLineId: inv.lines[0].id, quantity: 2 }] } as never);
    const left = (await inventory.itemBatches(ctx, syrup.id, {} as never)) as unknown as { data: { number: string; quantity: number }[] };
    const of = (no: string) => Number(left.data.find((b) => b.number === no)?.quantity ?? 0);
    expect([of('B1'), of('B2')]).toEqual([2, 4]);
  }));
});

describe('purchase', () => {
  async function bought(roundOff = false) {
    const s = await shop();
    const supplier = await purchase.createSupplier(s.ctx, { name: 'Gupta Wholesale', gstin: '09AABCG1234K1Z2', stateCode: '09' });
    const fan = await s.item({ name: 'Fan' });
    const input = { ...base, roundOff, contactId: supplier.id, supplierRef: 'GW/1', supplierDate: today, lines: [line(fan.id, 3, { unitPricePaise: 3_333 })] };
    return { ...s, supplier, fan, input };
  }

  it("posting a draft keeps the supplier's bill attached", story(async () => {
    const { ctx, input } = await bought();
    const d = await purchase.createPurchase(ctx, 'purchase_bill', { ...input, attachmentUrl: '/api/v1/files/abc' } as never, { draft: true });
    const p = await purchase.postBill(ctx, d.id, d.version);
    expect((await db().purchaseDocument.findUniqueOrThrow({ where: { id: p.id } })).attachmentUrl).toBe('/api/v1/files/abc');
  }));

  it('two people paying one bill at once: the second is refused', story(async () => {
    const { ctx, input } = await bought();
    const b = await purchase.createPurchase(ctx, 'purchase_bill', input);
    const stale = await purchase.getPurchase(ctx, b.id, 'purchase_bill');
    await purchase.paySupplier(ctx, b.id, { amountPaise: 5_000, method: 'cash' });
    await expect(purchase.setBillStatus(stale, stale.paidPaise + 1_000n, stale.returnedPaise)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  }));

  it('returning everything on a rounded bill leaves nothing to pay', story(async () => {
    const { ctx, input } = await bought(true);
    const b = await purchase.createPurchase(ctx, 'purchase_bill', input);
    expect(b.roundOffPaise).not.toBe(0n);
    await purchase.createPurchase(ctx, 'purchase_return', { ...base, contactId: b.contactId, sourceId: b.id, returnReason: 'damaged', lines: [{ ...line(b.lines[0].itemId!, 3), sourceLineId: b.lines[0].id }] });
    const after = await purchase.getPurchase(ctx, b.id);
    expect(after.totalPaise - after.paidPaise - after.returnedPaise).toBe(0n);
  }));

  it('goods returned on a paid bill: the supplier pays back, and never more than they owe', story(async () => {
    const { ctx, input } = await bought();
    const b = await purchase.createPurchase(ctx, 'purchase_bill', input);
    await purchase.paySupplier(ctx, b.id, { amountPaise: Number(b.totalPaise), method: 'upi' });
    await purchase.createPurchase(ctx, 'purchase_return', { ...base, contactId: b.contactId, sourceId: b.id, returnReason: 'damaged', lines: [{ ...line(b.lines[0].itemId!, 1), sourceLineId: b.lines[0].id }] });
    const owed = await purchase.getPurchase(ctx, b.id).then((x) => x.paidPaise + x.returnedPaise - x.totalPaise);
    expect(owed).toBeGreaterThan(0n);
    await expect(purchase.refundFromSupplier(ctx, b.id, { amountPaise: Number(owed) + 1, method: 'upi' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await purchase.refundFromSupplier(ctx, b.id, { amountPaise: Number(owed), method: 'upi' });
    const after = await purchase.getPurchase(ctx, b.id);
    expect(after.totalPaise - after.paidPaise - after.returnedPaise).toBe(0n);
    expect(after.status).toBe('paid');
  }));

  it('a cheque to a supplier needs its number', () => {
    expect(purchase.SupplierPaymentInput.safeParse({ amountPaise: 100, method: 'cheque' }).success).toBe(false);
    expect(purchase.SupplierPaymentInput.safeParse({ amountPaise: 100, method: 'cheque', reference: '000123' }).success).toBe(true);
  });
});

describe('inventory', () => {
  it('a transfer still on the way can be called back', story(async () => {
    const { t, ctx, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const main = (await inventory.listLocations(ctx)).data[0];
    const second = await db().stockLocation.create({ data: { tenantId: t, name: 'Second' } as never });
    await inventory.postEntry(ctx, { kind: 'opening', locationId: main.id, date: today, lines: [{ itemId: fan.id, quantity: 10, ratePaise: 5_000 }] });
    const tr = await inventory.postEntry(ctx, { kind: 'transfer', locationId: main.id, toLocationId: second.id, date: today, receiveNow: false, lines: [{ itemId: fan.id, quantity: 4 }] } as never);
    expect(await stockOf(fan.id)).toBe(6);
    await inventory.cancelTransfer(ctx, tr.id);
    expect(await stockOf(fan.id)).toBe(10);
    await expect(inventory.receiveTransfer(ctx, tr.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(inventory.cancelTransfer(ctx, tr.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  }));
});

describe('counter', () => {
  async function counter() {
    const s = await shop();
    const soap = await s.item({ name: 'Soap', trackStock: true });
    const loc = (await inventory.listLocations(s.ctx)).data[0];
    await inventory.postEntry(s.ctx, { kind: 'opening', locationId: loc.id, date: today, lines: [{ itemId: soap.id, quantity: 50, ratePaise: 4_000 }] });
    const c = await pos.saveCounter(s.ctx, null, pos.CounterInput.parse({ name: 'Counter 1', locationId: loc.id }));
    const shift = await pos.openShift(s.ctx, { counterId: c.id, openingCashPaise: 0 });
    return { ...s, soap, shift };
  }

  it('cash given twice on one bill is counted once', story(async () => {
    const { ctx, soap, shift } = await counter();
    const sale = await pos.sell(ctx, pos.SaleInput.parse({ shiftId: shift.id, lines: [{ itemId: soap.id, quantity: 1, unitPricePaise: 10_000 }], tenders: [{ method: 'cash', amountPaise: 6_000 }, { method: 'cash', amountPaise: 6_000 }] }));
    expect(sale).toMatchObject({ paidPaise: 10_000, changePaise: 2_000, duePaise: 0 });
    expect((await pos.shiftSummary(ctx, shift.id)).cash.expectedPaise).toBe(10_000n);
  }));

  it('a counter payment undone in the same shift comes off the cash expected', story(async () => {
    const { ctx, soap, shift } = await counter();
    const sale = await pos.sell(ctx, pos.SaleInput.parse({ shiftId: shift.id, lines: [{ itemId: soap.id, quantity: 1, unitPricePaise: 10_000 }], tenders: [{ method: 'cash', amountPaise: 11_800 }] }));
    const p = await db().payment.findFirstOrThrow({ where: { documentId: sale.id } });
    await billing.reversePayment(ctx, p.id);
    expect((await pos.shiftSummary(ctx, shift.id)).cash.expectedPaise).toBe(0n);
  }));
});

describe('payroll', () => {
  it('deductions larger than the wage do not block everyone else from being paid', story(async () => {
    const { ctx } = await shop();
    await setupHr.ensureHr(ctx);
    const e = await emp.createEmployee(ctx, emp.EmployeeInput.parse({ name: 'Ravi', phone: '9876543210', joinedOn: '2026-09-30', basicPaise: 1_500_000 }));
    await emp.setSalary(ctx, e.id, emp.SalaryInput.parse({ basicPaise: 1_500_000, items: [{ kind: 'deduction', name: 'Canteen', calc: 'fixed', amount: 200_000 }] }));
    const run = await pay.createRun(ctx, pay.RunInput.parse({ month: '2026-09', payDate: '2026-10-01' }));
    const slip = run.payslips[0];
    const taken = (slip.deductions as { amountPaise: number }[]).reduce((s, d) => s + d.amountPaise, 0);
    expect(BigInt(taken)).toBe(slip.deductionsPaise);
    expect(slip.netPaise).toBeGreaterThanOrEqual(0n);
    await pay.processRun(ctx, run.id);
    const bank = (await fin.ensureFinance(ctx)).find((a) => a.kind === 'bank')!;
    expect((await pay.paySalaries(ctx, run.id, { paidOn: '2026-10-01', accountId: bank.id })).status).toBe('paid');
  }));
});

describe('bookings', () => {
  async function booked() {
    const s = await shop();
    const cut = await s.item({ name: 'Haircut', type: 'service', gstRateBp: 500 });
    const start = new Date(Date.now() - DAY).toISOString();
    const a = await bk.createAppointment(s.ctx, bk.AppointmentInput.parse({ contactId: s.customer.id, itemId: cut.id, startAt: start }));
    return { ...s, a };
  }

  it('after its invoice is deleted or cancelled, the appointment can be invoiced again', story(async () => {
    const { ctx, a } = await booked();
    const one = await bk.invoiceAppointment(ctx, a.id);
    await billing.deleteDraft(ctx, one.id, 'invoice');
    const two = await bk.invoiceAppointment(ctx, a.id);
    await billing.issueInvoice(ctx, two.id);
    await billing.cancelInvoice(ctx, two.id, 'Wrong price');
    expect((await bk.invoiceAppointment(ctx, a.id)).id).not.toBe(two.id);
  }));

  it('a cancelled appointment cannot be invoiced', story(async () => {
    const { ctx, a } = await booked();
    await bk.setStatus(ctx, a.id, 'cancel', 'Customer ill');
    await expect(bk.invoiceAppointment(ctx, a.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  }));
});

describe('tasks', () => {
  it('a monthly task due on the 31st stays in the next month', story(async () => {
    const { ctx } = await shop();
    const t = await tasks.createTask(ctx, tasks.TaskInput.parse({ title: 'Send the rent', dueAt: '2027-01-31T06:00:00.000Z', repeat: 'monthly' }));
    await tasks.updateTask(ctx, t.id, { status: 'done', version: t.version });
    const next = await db().task.findFirstOrThrow({ where: { tenantId: ctx.tenantId, status: 'todo' } });
    expect(next.dueAt!.toISOString().slice(0, 10)).toBe('2027-02-28');
  }));

  it('marking a repeating task done, open and done again makes one next task', story(async () => {
    const { ctx } = await shop();
    let t = await tasks.createTask(ctx, tasks.TaskInput.parse({ title: 'Count cash', dueAt: new Date().toISOString(), repeat: 'daily' }));
    for (const status of ['done', 'todo', 'done'] as const) t = await tasks.updateTask(ctx, t.id, { status, version: t.version });
    expect(await db().task.count({ where: { tenantId: ctx.tenantId, status: 'todo' } })).toBe(1);
  }));
});

describe('who can change what', () => {
  it("someone who sees only their own work cannot change another person's ticket or project", story(async () => {
    const { ctx, otherCtx } = await shop();
    const own: TenantCtx = { ...otherCtx, scope: 'own' };
    const ticket = await sp.createTicket(ctx, sp.TicketInput.parse({ subject: 'Fan noise', guestName: 'Ravi', guestPhone: '9876500001' }));
    await expect(sp.updateTicket(own, ticket.id, sp.TicketPatch.parse({ priority: 'urgent', version: ticket.version }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(sp.reply(own, ticket.id, sp.ReplyInput.parse({ body: 'Hello' }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const input = tasks.ProjectInput.parse({ name: 'Diwali display', ownerId: ctx.userId });
    const p = await tasks.createProject(ctx, input);
    await expect(tasks.updateProject(own, p.id, input, p.version)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  }));
});

describe('crm', () => {
  it('winning a deal with a lead makes the lead a customer', story(async () => {
    const { t, ctx } = await shop();
    await crm.getSetup(ctx);
    const place = await crm.resolveStage(ctx, 'lead');
    const lead = await db().contact.create({ data: { tenantId: t, type: 'lead', name: 'Anita', phone: '9876500011', stateCode: '09', leadStatus: 'new', ...place, ownerId: ctx.userId, createdBy: ctx.userId } });
    const deal = await crm.convertLeadToDeal(ctx, lead.id, crm.ConvertInput.parse({ title: 'Fans' }));
    await crm.closeDeal(ctx, deal.id, 'won');
    expect((await db().contact.findUniqueOrThrow({ where: { id: lead.id } })).type).toBe('customer');
  }));
});

describe('attendance', () => {
  it('a night shift is clocked out the next morning, on the day it began', story(async () => {
    const { t, ctx } = await shop();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T06:05:00+05:30') });
    try {
      await setupHr.ensureHr(ctx);
      const e = await db().employee.create({ data: { tenantId: t, code: 'E1', name: 'Guard', joinedOn: dateOnly('2026-01-01'), memberId: ctx.memberId, employmentType: 'full_time', payType: 'monthly', basicPaise: 1_500_000n } });
      await db().attendance.create({ data: { tenantId: t, employeeId: e.id, date: dateOnly('2026-12-09'), status: 'present', clockIn: '22:00', source: 'self' } });
      expect((await time.myToday(ctx)).today?.clockIn).toBe('22:00');
      await time.clock(ctx, 'out');
      const row = await db().attendance.findFirstOrThrow({ where: { employeeId: e.id } });
      expect(row.clockOut).toBe('06:05');
      expect(row.workedMinutes).toBeGreaterThan(400);
      expect(await db().attendance.count({ where: { employeeId: e.id } })).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  }));
});

describe('advances', () => {
  it('an advance cannot be used twice', story(async () => {
    const { t, ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const adv = await db().payment.create({ data: { tenantId: t, contactId: customer.id, number: 'RCT-1', amountPaise: 10_000n, method: 'cash', paidOn: dateOnly(today), createdBy: ctx.userId } });
    const bills = [];
    for (let i = 0; i < 2; i++) bills.push(await billing.issueInvoice(ctx, (await billing.createDocument(ctx, 'invoice', { contactId: customer.id, lines: [line(fan.id, 1)] })).id));
    await billing.useAdvance(ctx, bills[0].id, { paymentId: adv.id, amountPaise: 10_000 } as never);
    await expect(billing.useAdvance(ctx, bills[1].id, { paymentId: adv.id, amountPaise: 1_000 } as never)).rejects.toBeTruthy();
  }));
});
