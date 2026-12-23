import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import { dateOnly, todayIST } from '../kernel/gst';
import { MODULE_KEYS } from '../contracts/modules';
import * as billing from '../modules/billing/service';
import * as orders from '../modules/billing/orders';
import { createCreditNote } from '../modules/billing/creditNotes';
import * as purchase from '../modules/purchase/service';
import { itcRegister } from '../modules/purchase/reports';
import * as inventory from '../modules/inventory/service';
import { gstSummary } from '../modules/finance/books';
import * as fin from '../modules/finance/service';
import * as time from '../modules/hr/time';
import * as setupHr from '../modules/hr/setup';

// Ordinary days that go a little differently: the second round of stories, about features that were
// already there (the first round is moduleScenarios.test.ts). One test per story.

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

async function shop(preferences: Record<string, unknown> = {}) {
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const owner = await db().user.create({ data: { name: 'Owner', email: `ev-${n}@example.test`, mobile: `+917${n}` } });
  const tenant = await db().tenant.create({ data: { name: `Everyday ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09', gstin: '09AAACS1234F1Z5', preferences: preferences as never } });
  const roleId = (await prisma.role.findFirstOrThrow({ where: { key: 'owner', tenantId: null }, select: { id: true } })).id;
  const m = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, roleId, status: 'active' } });
  const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: owner.id, memberId: m.id, roleId, sessionId: randomUUID(), branchIds: [], scope: 'all' };
  const customer = await db().contact.create({ data: { tenantId: tenant.id, type: 'customer', name: 'Sharma Traders', phone: '9811000000', stateCode: '09' } });
  const supplier = await db().contact.create({ data: { tenantId: tenant.id, type: 'supplier', name: 'Gupta Agencies', phone: '9811000001', stateCode: '09', gstin: '09AAACG1234F1Z5' } });
  const item = (data: Record<string, unknown>) => db().item.create({ data: { tenantId: tenant.id, unit: 'pcs', pricePaise: 10_000n, gstRateBp: 1800, trackStock: true, ...data } as never });
  const main = (await inventory.listLocations(ctx)).data[0];
  const stock = (itemId: string, quantity: number, over: Record<string, unknown> = {}) => inventory.postEntry(ctx, { kind: 'opening', locationId: main.id, date: today, lines: [{ itemId, quantity, ratePaise: 5_000, ...over }] });
  return { t: tenant.id, ctx, customer, supplier, item, main, stock };
}
const line = (itemId: string, quantity: number, over: Record<string, unknown> = {}) => ({ itemId, quantity, unitPricePaise: 10_000, discountPaise: 0, gstRateBp: 1800, ...over });
const stockOf = async (itemId: string) => Number((await db().stockBalance.aggregate({ where: { itemId }, _sum: { quantity: true } }))._sum.quantity ?? 0);
const base = { reverseCharge: false, chargesPaise: 0, chargesGstBp: 0, roundOff: false };
const ref = () => `S-${randomUUID().slice(0, 8)}`;
const edit = (d: Awaited<ReturnType<typeof billing.getDocument>>, lines: unknown[]) => ({ contactId: d.contactId, lines: lines as never });
const kept = (l: { id: string; itemId: string | null; sourceLineId: string | null; quantity: unknown }, quantity = Number(l.quantity)) => line(l.itemId!, quantity, { sourceLineId: l.sourceLineId });

describe('sales', () => {
  it('goods sent on a challan, billed, then returned: they go back to the same batch at the same cost', story(async () => {
    const { ctx, customer, item, stock } = await shop();
    const syrup = await item({ name: 'Syrup', tracking: 'batch' });
    await stock(syrup.id, 10, { batchNo: 'B1', expiryDate: day(200) });
    const ch = await billing.createDocument(ctx, 'delivery_challan', { contactId: customer.id, lines: [line(syrup.id, 4)] });
    const inv = await billing.issueInvoice(ctx, (await orders.invoiceFromChallan(ctx, ch.id)).id);
    await createCreditNote(ctx, inv.id, { type: 'return', reason: 'damaged', lines: [{ sourceLineId: inv.lines[0].id, quantity: 3 }] });
    expect(await stockOf(syrup.id)).toBe(9);
    expect(Number((await db().stockBatchBalance.findFirstOrThrow({ where: { batchId: (await db().stockBatch.findFirstOrThrow({ where: { itemId: syrup.id } })).id } })).quantity)).toBe(9);
  }));

  it('a serial number sold on a challan can come back', story(async () => {
    const { ctx, customer, item, stock } = await shop();
    const phone = await item({ name: 'Phone', tracking: 'serial' });
    await stock(phone.id, 2, { serials: ['A1', 'A2'] });
    const ch = await billing.createDocument(ctx, 'delivery_challan', { contactId: customer.id, lines: [line(phone.id, 1, { serials: ['A1'] })] });
    const inv = await billing.issueInvoice(ctx, (await orders.invoiceFromChallan(ctx, ch.id)).id);
    await createCreditNote(ctx, inv.id, { type: 'return', reason: 'damaged', lines: [{ sourceLineId: inv.lines[0].id, quantity: 1 }] });
    expect(await stockOf(phone.id)).toBe(2);
  }));

  it('a bill made from a challan keeps its quantity; something extra on it leaves the shelf', story(async () => {
    const { ctx, customer, item, stock } = await shop();
    const fan = await item({ name: 'Fan' });
    const bulb = await item({ name: 'Bulb' });
    await stock(fan.id, 10);
    await stock(bulb.id, 10);
    const ch = await billing.createDocument(ctx, 'delivery_challan', { contactId: customer.id, lines: [line(fan.id, 4)] });
    const draft = await orders.invoiceFromChallan(ctx, ch.id);
    await expect(billing.updateDocument(ctx, draft.id, 'invoice', edit(draft, [kept(draft.lines[0], 6)]), draft.version)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const saved = await billing.updateDocument(ctx, draft.id, 'invoice', edit(draft, [{ ...kept(draft.lines[0]), unitPricePaise: 9_000 }, line(bulb.id, 2)]), draft.version);
    await billing.issueInvoice(ctx, saved.id);
    expect(await stockOf(fan.id)).toBe(6);
    expect(await stockOf(bulb.id)).toBe(8);
    await billing.cancelInvoice(ctx, saved.id, 'Wrong rate');
    expect(await stockOf(fan.id)).toBe(6);
    expect(await stockOf(bulb.id)).toBe(10);
  }));

  it('a draft from an order cannot be changed to more than the order', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan', trackStock: false });
    const o = await billing.createDocument(ctx, 'sales_order', { contactId: customer.id, lines: [line(fan.id, 10)] });
    await orders.invoiceFromOrder(ctx, o.id, { lines: [{ sourceLineId: o.lines[0].id, quantity: 6 }] });
    const second = await orders.invoiceFromOrder(ctx, o.id, { lines: [{ sourceLineId: o.lines[0].id, quantity: 3 }] });
    await expect(billing.updateDocument(ctx, second.id, 'invoice', edit(second, [kept(second.lines[0], 5)]), second.version)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await billing.updateDocument(ctx, second.id, 'invoice', edit(second, [kept(second.lines[0], 4)]), second.version);
    expect((await billing.getDocument(ctx, o.id, 'sales_order')).status).toBe('completed');
  }));

  it('an invoice, a challan and an advance cannot be dated in the future; a draft can wait', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan', trackStock: false });
    const doc = { contactId: customer.id, issueDate: day(5), lines: [line(fan.id, 1)] };
    const draft = await billing.createDocument(ctx, 'invoice', doc);
    await expect(billing.issueInvoice(ctx, draft.id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(billing.createDocument(ctx, 'delivery_challan', doc)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(billing.recordAdvance(ctx, { contactId: customer.id, amountPaise: 1000, method: 'cash', paidOn: day(5) })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  }));

  it('goods on an old bill without GST can still come back after the GST date', story(async () => {
    const { ctx, customer, item } = await shop();
    const rice = await item({ name: 'Rice', trackStock: false, gstRateBp: 0 });
    const old = await billing.createDocument(ctx, 'invoice', { contactId: customer.id, issueDate: day(-800), lines: [line(rice.id, 2, { gstRateBp: 0 })] }, { issue: true });
    const note = await createCreditNote(ctx, old.id, { type: 'return', reason: 'quality', lines: [{ sourceLineId: old.lines[0].id, quantity: 1 }] });
    expect(note.totalPaise).toBe(10_000n);
  }));

  it('an invoice with an e-invoice number older than a day is corrected with a credit note, not cancelled', story(async () => {
    const { ctx, customer, item } = await shop();
    const fan = await item({ name: 'Fan', trackStock: false });
    const inv = await billing.createDocument(ctx, 'invoice', { contactId: customer.id, issueDate: day(-5), lines: [line(fan.id, 1)] }, { issue: true });
    await db().salesDocument.update({ where: { id: inv.id }, data: { irn: 'a'.repeat(64), irnAckDate: dateOnly(day(-3)) } });
    await expect(billing.cancelInvoice(ctx, inv.id, 'Wrong item')).rejects.toMatchObject({ code: 'CONFLICT' });
  }));
});

describe('purchase and stock', () => {
  it('cash to one supplier over ₹10,000 in a day is refused, also in small parts', story(async () => {
    const { ctx, supplier, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const bill = await purchase.createPurchase(ctx, 'purchase_bill', { ...base, contactId: supplier.id, supplierRef: ref(), supplierDate: today, lines: [line(fan.id, 200)] });
    await purchase.paySupplier(ctx, bill.id, { amountPaise: 600_000, method: 'cash' });
    await expect(purchase.paySupplier(ctx, bill.id, { amountPaise: 600_000, method: 'cash' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await purchase.paySupplier(ctx, bill.id, { amountPaise: 400_000, method: 'cash' });
  }));

  it('a purchase whose batch is already sold cannot be cancelled', story(async () => {
    const { ctx, customer, supplier, item } = await shop();
    const syrup = await item({ name: 'Syrup', tracking: 'batch' });
    const buy = () => purchase.createPurchase(ctx, 'purchase_bill', { ...base, contactId: supplier.id, supplierRef: ref(), supplierDate: today, lines: [line(syrup.id, 10, { batchNo: 'B1', expiryDate: day(200) })] });
    const bill = await buy();
    const inv = await billing.createDocument(ctx, 'invoice', { contactId: customer.id, lines: [line(syrup.id, 8)] }, { issue: true });
    await expect(purchase.cancelPurchase(ctx, bill.id, 'Wrong bill')).rejects.toMatchObject({ code: 'CONFLICT' });
    await billing.cancelInvoice(ctx, inv.id, 'Wrong bill');
    await purchase.cancelPurchase(ctx, bill.id, 'Wrong bill');
    expect(await stockOf(syrup.id)).toBe(0);
  }));

  it('an item written twice on a stock count is refused', story(async () => {
    const { ctx, item, main, stock } = await shop();
    const fan = await item({ name: 'Fan' });
    await stock(fan.id, 10);
    await expect(inventory.postCount(ctx, { locationId: main.id, lines: [{ itemId: fan.id, counted: 8 }, { itemId: fan.id, counted: 8 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await inventory.postCount(ctx, { locationId: main.id, lines: [{ itemId: fan.id, counted: 8 }] });
    expect(await stockOf(fan.id)).toBe(8);
  }));

  it('moving to the composition scheme leaves the purchase credit of earlier months as it was', story(async () => {
    const { t, ctx, supplier, item } = await shop();
    const fan = await item({ name: 'Fan' });
    const buy = (issueDate: string) => purchase.createPurchase(ctx, 'purchase_bill', { ...base, contactId: supplier.id, supplierRef: ref(), supplierDate: issueDate, issueDate, lines: [line(fan.id, 1)] });
    const first = await buy(day(-1));
    const account = (await fin.listAccounts(ctx)).find((a) => a.kind === 'bank')!;
    const category = (await fin.listCategories(ctx, 'expense'))[0].name;
    const spend = { category, amountPaise: 11_800, accountId: account.id, gstBill: true, billNo: 'E1', vendorGstin: '09AAACG1234F1Z5', gstRateBp: 1800 };
    await fin.createExpense(ctx, { ...spend, paidOn: day(-1) } as never);
    const range = { from: day(-10), to: today };
    const before = await gstSummary(ctx, range);
    expect(before.input.bills.cgstPaise + before.input.expenses.cgstPaise).toBe(1_800n);
    await db().tenant.update({ where: { id: t }, data: { preferences: { taxes: { composition: true, compositionRateBp: 100 } } } });
    await buy(today);
    await fin.createExpense(ctx, { ...spend, billNo: 'E2', paidOn: today } as never);
    const after = await gstSummary(ctx, range);
    expect(after.inputTotal).toEqual(before.inputTotal);
    expect((await itcRegister(ctx, range)).totals.cgstPaise).toBe(900n);
    // Goods going back take back the credit their own bill took
    await purchase.createPurchase(ctx, 'purchase_return', { ...base, contactId: supplier.id, sourceId: first.id, lines: [line(fan.id, 1, { sourceLineId: first.lines[0].id })] });
    expect((await gstSummary(ctx, range)).input.returns.cgstPaise).toBe(-900n);
  }));
});

describe('leave', () => {
  async function office() {
    const s = await shop();
    const types = await setupHr.listLeaveTypes(s.ctx);
    const el = types.find((x) => x.carryForward)!;
    const cl = types.find((x) => x.paid && !x.carryForward && Number(x.daysPerYear) > 0)!;
    const staff = await db().employee.create({ data: { tenantId: s.t, code: 'E1', name: 'Ravi', joinedOn: dateOnly('2024-06-01'), createdAt: new Date('2025-02-01T00:00:00Z') } as never });
    const took = (typeId: string, from: string, to: string, days: number) => db().leaveApplication.create({ data: { tenantId: s.t, employeeId: staff.id, leaveTypeId: typeId, fromDate: dateOnly(from), toDate: dateOnly(to), days, reason: 'Home', status: 'approved' } as never });
    const of = async (typeId: string, date: string) => (await time.balances(s.ctx, { employeeId: staff.id, date })).data[0].leave.find((l) => l.typeId === typeId)!;
    return { ...s, el, cl, staff, took, of };
  }

  it('days not taken move to the next year, only for leave that carries forward', story(async () => {
    const { el, cl, took, of } = await office();
    await took(el.id, '2025-03-03', '2025-03-07', 5);
    const year = Number(el.daysPerYear);
    expect((await of(el.id, '2025-12-01')).left).toBe(year - 5);
    expect((await of(el.id, '2026-02-01')).left).toBe(2 * year - 5);
    expect((await of(cl.id, '2026-02-01')).left).toBe(Number(cl.daysPerYear));
  }));

  it('a limit on what moves to the next year is kept', story(async () => {
    const { el, of } = await office();
    await db().leaveType.update({ where: { id: el.id }, data: { carryMaxDays: 4 } });
    const next = await of(el.id, '2026-02-01');
    expect(next.carried).toBe(4);
    expect(next.left).toBe(Number(el.daysPerYear) + 4);
  }));

  it('leave over New Year takes each year\'s own days', story(async () => {
    const { cl, took, of } = await office();
    // Mon 29 Dec 2025 to Fri 2 Jan 2026: three working days in the old year, two in the new
    await took(cl.id, '2025-12-29', '2026-01-02', 5);
    expect((await of(cl.id, '2025-12-15')).used).toBe(3);
    expect((await of(cl.id, '2026-01-15')).used).toBe(2);
  }));
});
