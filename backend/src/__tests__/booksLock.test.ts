import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import { dateOnly, todayIST } from '../kernel/gst';
import { MODULE_KEYS } from '../contracts/modules';
import * as billing from '../modules/billing/service';
import * as purchase from '../modules/purchase/service';
import * as inventory from '../modules/inventory/service';
import * as fin from '../modules/finance/service';
import * as books from '../modules/finance/books';
import { updatePreferences } from '../modules/tenancy/workspace';

// Books lock (Finance > Setup): what is dated up to the lock can't move the books; work after it,
// and settling an old invoice today, goes on as usual.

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

/** The database refuses it. A refusal ends a transaction, so each try has its own savepoint here */
async function refused(fn: () => Promise<unknown>) {
  await db().$executeRawUnsafe('SAVEPOINT try_it');
  await expect(fn()).rejects.toThrow(/BOOKS_LOCKED/);
  await db().$executeRawUnsafe('ROLLBACK TO SAVEPOINT try_it');
}

const today = todayIST();
const day = (n: number) => new Date(dateOnly(today).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const OLD = day(-5);
const LOCK = day(-3);

async function shop() {
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const owner = await db().user.create({ data: { name: 'Owner', email: `bl-${n}@example.test`, mobile: `+917${n}` } });
  const tenant = await db().tenant.create({ data: { name: `Lock ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09', gstin: '09AAACS1234F1Z5' } });
  const roleId = (await prisma.role.findFirstOrThrow({ where: { key: 'owner', tenantId: null }, select: { id: true } })).id;
  const m = await db().tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, roleId, status: 'active' } });
  const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: owner.id, memberId: m.id, roleId, sessionId: randomUUID(), branchIds: [], scope: 'all' };
  const customer = await db().contact.create({ data: { tenantId: tenant.id, type: 'customer', name: 'Sharma Traders', phone: '9811000000', stateCode: '09' } });
  const supplier = await db().contact.create({ data: { tenantId: tenant.id, type: 'supplier', name: 'Verma Supplies', phone: '9811000001', stateCode: '09' } });
  const fan = await db().item.create({ data: { tenantId: tenant.id, unit: 'pcs', pricePaise: 10_000n, gstRateBp: 1800, name: 'Fan', trackStock: true } as never });
  const lock = (d: string | null) => updatePreferences(tenant.id, 'finance', { lockedUpTo: d });
  await fin.listCategories(ctx, 'expense'); // makes the first cash and bank accounts
  const cash = await db().finAccount.findFirstOrThrow({ where: { tenantId: tenant.id, kind: 'cash' } });
  const bank = await db().finAccount.findFirstOrThrow({ where: { tenantId: tenant.id, kind: { not: 'cash' } } });
  const expense = (paidOn: string, over = {}) => fin.ExpenseInput.parse({ category: 'Rent', amountPaise: 50_000, paidOn, accountId: cash.id, ...over });
  return { t: tenant.id, ctx, customer, supplier, fan, lock, cash, bank, expense };
}
const line = (itemId: string, quantity = 1) => ({ itemId, quantity, unitPricePaise: 10_000, discountPaise: 0, gstRateBp: 1800 });

describe('books lock', () => {
  it('an old invoice can be paid today, but not cancelled, back-dated or paid on an old date', story(async () => {
    const { ctx, customer, fan, lock } = await shop();
    const make = async (issueDate: string) => (await billing.createDocument(ctx, 'invoice', { contactId: customer.id, issueDate, lines: [line(fan.id)] })).id;
    const old = await billing.issueInvoice(ctx, await make(OLD));
    expect(old.issueDate.toISOString().slice(0, 10)).toBe(OLD);
    const draft = await make(OLD);
    await lock(LOCK);
    await refused(() => billing.cancelInvoice(ctx, old.id, 'Wrong customer'));
    await refused(() => billing.issueInvoice(ctx, draft));
    await refused(() => billing.recordPayment(ctx, old.id, { amountPaise: 1_000, method: 'cash', paidOn: OLD } as never));
    const paid = await billing.recordPayment(ctx, old.id, { amountPaise: Number(old.totalPaise), method: 'cash', paidOn: today } as never);
    expect(paid.status).toBe('paid');
    const p = await db().payment.findFirstOrThrow({ where: { documentId: old.id } });
    await billing.reversePayment(ctx, p.id);
    // Drafts are not in the books, so they can still be thrown away
    await billing.deleteDraft(ctx, draft, 'invoice');
    // The day after the lock is open
    const next = await billing.issueInvoice(ctx, await make(day(-2)));
    await billing.cancelInvoice(ctx, next.id, 'Wrong customer');
  }));

  it('an old supplier bill cannot be cancelled or added; paying it today works', story(async () => {
    const { ctx, supplier, fan, lock } = await shop();
    const input = (d: string, ref: string) => purchase.PurchaseInput.parse({ contactId: supplier.id, issueDate: d, supplierDate: d, supplierRef: ref, lines: [line(fan.id, 2)] });
    const bill = await purchase.createPurchase(ctx, 'purchase_bill', input(OLD, 'V-1'));
    await lock(LOCK);
    await refused(() => purchase.createPurchase(ctx, 'purchase_bill', input(OLD, 'V-2')));
    await refused(() => purchase.cancelPurchase(ctx, bill.id, 'Wrong supplier'));
    await purchase.paySupplier(ctx, bill.id, purchase.SupplierPaymentInput.parse({ amountPaise: 1_000, method: 'cash', paidOn: today }));
  }));

  it('expenses, income, transfers, journals and account openings up to the lock stay as they are', story(async () => {
    const { ctx, t, lock, cash, bank, expense } = await shop();
    const e = await fin.createExpense(ctx, expense(OLD));
    const recent = await fin.createExpense(ctx, expense(today));
    const journal = (d: string) => books.JournalInput.parse({ journalOn: d, narration: 'Correction', lines: [{ ledgerKey: `cash:${cash.id}`, debitPaise: 100, creditPaise: 0 }, { ledgerKey: `cash:${bank.id}`, debitPaise: 0, creditPaise: 100 }] });
    const j = await books.createJournal(ctx, journal(OLD));
    await db().finAccount.update({ where: { id: bank.id }, data: { openingPaise: 5_000n, openingDate: dateOnly(OLD) } });
    const [earned] = await fin.listCategories(ctx, 'income');
    await lock(LOCK);
    await refused(() => fin.createExpense(ctx, expense(LOCK)));
    await refused(() => fin.updateExpense(ctx, e.id, expense(OLD, { amountPaise: 60_000 }), e.version));
    await refused(() => fin.updateExpense(ctx, e.id, expense(today), e.version));
    await refused(() => fin.updateExpense(ctx, recent.id, expense(OLD), recent.version));
    await refused(() => db().expense.delete({ where: { id: e.id } }));
    await refused(() => fin.createIncome(ctx, fin.IncomeInput.parse({ category: earned.name, amountPaise: 100, receivedOn: OLD, accountId: bank.id })));
    await refused(() => fin.createTransfer(ctx, fin.TransferInput.parse({ fromAccountId: bank.id, toAccountId: cash.id, amountPaise: 100, transferOn: OLD })));
    await refused(() => books.createJournal(ctx, journal(OLD)));
    await refused(() => db().journal.delete({ where: { id: j.id } }));
    await refused(() => db().finAccount.update({ where: { id: bank.id }, data: { openingPaise: 9_000n } }));
    // A note on an old expense changes no figure
    await fin.updateExpense(ctx, e.id, expense(OLD, { notes: 'Paid to the landlord' }), e.version);
    await books.createJournal(ctx, journal(today));
    // A category can still be renamed, on old entries too, and the lock holds afterwards
    const c = await db().finCategory.findFirstOrThrow({ where: { tenantId: t, kind: 'expense', name: 'Rent' } });
    await fin.renameCategory(ctx, c.id, 'Shop rent');
    expect((await db().expense.findUniqueOrThrow({ where: { id: e.id } })).category).toBe('Shop rent');
    await refused(() => fin.createExpense(ctx, expense(OLD, { category: 'Shop rent' })));
  }));

  it('stock: no old entries, but goods sent before the lock can be received or called back', story(async () => {
    const { ctx, t, fan, lock } = await shop();
    const main = await inventory.listLocations(ctx).then((r) => (r as unknown as { data: { id: string }[] }).data[0]);
    const other = await db().stockLocation.create({ data: { tenantId: t, name: 'Depot' } });
    const entry = (over: object) => inventory.EntryInput.parse({ kind: 'stock_in', locationId: main.id, date: OLD, lines: [{ itemId: fan.id, quantity: 10, ratePaise: 5_000 }], ...over });
    await inventory.postEntry(ctx, entry({}));
    const send = () => inventory.postEntry(ctx, entry({ kind: 'transfer', toLocationId: other.id, receiveNow: false, lines: [{ itemId: fan.id, quantity: 2 }] })) as Promise<{ id: string }>;
    const [a, b] = [await send(), await send()];
    await lock(LOCK);
    await refused(() => inventory.postEntry(ctx, entry({})));
    await inventory.cancelTransfer(ctx, a.id);
    await inventory.receiveTransfer(ctx, b.id);
    expect(Number((await db().stockBalance.aggregate({ where: { itemId: fan.id }, _sum: { quantity: true } }))._sum.quantity)).toBe(10);
  }));

  it('the lock is a day before today; taking it off opens the books; other finance settings keep it', story(async () => {
    const { ctx, t, lock, expense } = await shop();
    await expect(lock(today)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await lock(LOCK);
    await updatePreferences(t, 'finance', { receiptRequiredAbovePaise: 1_000_000 });
    await refused(() => fin.createExpense(ctx, expense(OLD)));
    await lock(null);
    await fin.createExpense(ctx, expense(OLD));
  }));

  it('people read a plain message, not a database error', async () => {
    await expect(withPlatform(async () => {
      const { ctx, lock, expense } = await shop();
      await lock(LOCK);
      await fin.createExpense(ctx, expense(OLD));
    })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/^Books are locked up to \d+ \w+ \d{4}\./) });
  });
});
