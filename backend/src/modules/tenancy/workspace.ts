import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { db, withPlatform } from '../../kernel/db';
import { AppError } from '../../kernel/errors';
import { GST_RATES_BP, financialYear, todayIST } from '../../kernel/gst';
import { DateStr } from '../../kernel/query';
import * as rules from '../../contracts/validation';
import {
  BRANCH_BANDS,
  DEFAULT_INDUSTRY,
  GOALS,
  SETUP_STEPS,
  TEAM_SIZES,
  brandColorError,
  industryByKey,
  storedIndustryKey,
  prefixError,
  withDefaults,
  type ProvisioningStatus,
  type SetupState,
  type SetupStepKey,
  type WorkspacePreferences,
  type WorkspaceProfile,
} from '../../contracts/workspace';
import { audit } from '../audit/service';
import { getTenant } from './service';
import { FILE_REF } from '../../kernel/zodRules';
import { optionalText, zGstin, zStateCode } from '../../kernel/zodRules';

// Phase 1: workspace profile (signup answers), preferences (documents, payments, taxes,
// branding), setup-wizard progress and the provisioning status behind the loading screen.

const fromRule = (rule: rules.Rule) => (v: string, c: z.RefinementCtx) => {
  const message = rule(v);
  if (message) c.addIssue({ code: z.ZodIssueCode.custom, message });
};
const BUSINESS_TYPES = rules.BUSINESS_TYPES.map((b) => b.key) as [rules.BusinessType, ...rules.BusinessType[]];
const MODULE_KEY = z.string().regex(/^[a-z]{2,20}$/);

export const ProfileInput = z.object({
  businessType: z.enum(BUSINESS_TYPES).optional(),
  gstRegistered: z.boolean().optional(),
  pan: z.union([z.literal('').transform(() => null), z.string().transform(rules.upperNoSpaces).superRefine(fromRule(rules.pan))]).nullish(),
  teamSize: z.enum(TEAM_SIZES).optional(),
  branches: z.enum(BRANCH_BANDS).optional(),
  subIndustry: z.string().trim().max(60).nullish(),
  industryRequested: z.string().trim().max(80).nullish(),
  goals: z.array(z.enum(GOALS.map((g) => g.key) as [string, ...string[]])).max(GOALS.length).optional(),
  modules: z.array(MODULE_KEY).max(20).optional(),
  heardFrom: z.string().trim().max(60).nullish(),
  phone: z.union([z.literal('').transform(() => null), z.string().superRefine(fromRule(rules.phone)).transform(rules.storedPhone)]).nullish(),
  email: z.union([z.literal('').transform(() => null), z.string().trim().toLowerCase().superRefine(fromRule(rules.email))]).nullish(),
  dateFormat: z.enum(['d_mmm_yyyy', 'dd_mm_yyyy', 'yyyy_mm_dd']).optional(),
  numberFormat: z.enum(['indian', 'international']).optional(),
  weekStart: z.enum(['monday', 'sunday']).optional(),
});

/** PAN 4th letter → business type, so signup never has to ask */
const PAN_TO_TYPE: Partial<Record<string, rules.BusinessType>> = { P: 'proprietor', F: 'partnership', C: 'private_ltd', T: 'trust' };

/**
 * The business half of signup (also "Add another business" for a signed-in user). Only the
 * name, GST status and state are asked; everything else has a default and is set later in
 * Settings. Every new business starts on the plain setup (Customers, Items…), whatever it does.
 */
export const BusinessSignup = z
  .object({
    businessName: z.string().trim().min(2, 'Use at least 2 characters').max(100, 'Keep it under 100 characters'),
    businessType: z.enum(BUSINESS_TYPES).optional(),
    gstRegistered: z.boolean(),
    gstin: optionalText(zGstin),
    composition: z.boolean().default(false),
    legalName: optionalText(z.string().trim().max(160)),
    stateCode: zStateCode,
    teamSize: z.enum(TEAM_SIZES).optional(),
    branches: z.enum(BRANCH_BANDS).optional(),
    industryKey: z.string().refine((k) => !!industryByKey(k), 'Choose your industry').default(DEFAULT_INDUSTRY),
    subIndustry: optionalText(z.string().trim().max(60)),
    industryRequested: optionalText(z.string().trim().max(80)),
    goals: z.array(z.enum(GOALS.map((g) => g.key) as [string, ...string[]])).max(GOALS.length).default([]),
    modules: z.array(MODULE_KEY).max(20).default([]),
    heardFrom: optionalText(z.string().trim().max(60)),
    couponCode: optionalText(z.string().trim().toUpperCase().max(20)),
    /** A vendor's or salesperson's code, from a ?ref= link or typed in */
    referralCode: optionalText(z.string().trim().toUpperCase().max(20)),
    referralVia: z.enum(['link', 'code']).default('code'),
    /** "Send me product updates" at signup */
    marketingOptIn: z.boolean().default(false),
    termsAccepted: z.literal(true, { errorMap: () => ({ message: 'Please accept the Terms and Privacy Policy' }) }),
  })
  .superRefine((b, c) => {
    if (b.gstRegistered && !b.gstin) c.addIssue({ code: z.ZodIssueCode.custom, path: ['gstin'], message: 'Enter your GSTIN' });
    const mismatch = rules.gstinStateMismatch(b.gstin, b.stateCode) ?? (b.gstin && b.businessType ? rules.panTypeMismatch(b.gstin.slice(2, 12), b.businessType) : null);
    if (mismatch) c.addIssue({ code: z.ZodIssueCode.custom, path: ['gstin'], message: mismatch });
  });
export type BusinessSignup = z.infer<typeof BusinessSignup>;

/** Map the signup answers onto createTenant() input. */
export function signupToTenant(b: BusinessSignup) {
  const industry = industryByKey(b.industryKey)!;
  const gstin = b.gstRegistered ? (b.gstin ?? undefined) : undefined;
  const profile: WorkspaceProfile = {
    businessType: b.businessType ?? (gstin ? PAN_TO_TYPE[gstin[5]] : undefined),
    gstRegistered: b.gstRegistered,
    pan: gstin ? gstin.slice(2, 12) : null,
    teamSize: b.teamSize,
    branches: b.branches,
    subIndustry: b.subIndustry ?? null,
    industryRequested: b.industryRequested ?? null,
    goals: b.goals as WorkspaceProfile['goals'],
    modules: b.modules,
    heardFrom: b.heardFrom ?? null,
  };
  return {
    businessName: b.businessName,
    industryKey: storedIndustryKey(b.industryKey, b.subIndustry),
    gstin,
    billingStateCode: b.stateCode,
    legalName: b.legalName ?? null,
    profile: { ...profile, industry: industry.key, composition: !!gstin && b.composition, marketingOptIn: b.marketingOptIn },
  };
}

const Prefix = z.string().trim().superRefine((v, c) => {
  const message = prefixError(v);
  if (message) c.addIssue({ code: z.ZodIssueCode.custom, message });
});

export const PREFERENCE_SCHEMAS = {
  documents: z.object({
    invoicePrefix: Prefix,
    quotationPrefix: Prefix,
    receiptPrefix: Prefix,
    creditNotePrefix: Prefix,
    salesOrderPrefix: Prefix,
    deliveryChallanPrefix: Prefix,
    debitNotePrefix: Prefix,
    purchaseOrderPrefix: Prefix,
    goodsReceiptPrefix: Prefix,
    purchaseBillPrefix: Prefix,
    purchaseReturnPrefix: Prefix,
    supplierPaymentPrefix: Prefix,
    expensePrefix: Prefix,
    incomePrefix: Prefix,
    transferPrefix: Prefix,
    journalPrefix: Prefix,
    template: z.enum(['classic', 'modern', 'compact']),
    paper: z.enum(['a4', '80mm', '58mm']),
    terms: z.string().trim().max(2000, 'Keep terms under 2,000 characters'),
    quotationTerms: z.string().trim().max(2000, 'Keep terms under 2,000 characters'),
    showHsnSummary: z.boolean(),
    showSignatory: z.boolean(),
    signatureUrl: z.string().regex(FILE_REF, "Upload the signature again").nullable(),
  }),
  payments: z
    .object({
      bankHolder: z.string().trim().max(120),
      bankAccount: z.string().transform((v) => v.replace(/\s/g, '')),
      ifsc: z.string().transform(rules.upperNoSpaces),
      upiId: z.string().trim(),
      showUpiQr: z.boolean(),
    })
    .superRefine((p, c) => {
      const any = p.bankHolder || p.bankAccount || p.ifsc;
      if (any) {
        if (!p.bankHolder) c.addIssue({ code: z.ZodIssueCode.custom, path: ['bankHolder'], message: 'Add the account holder name' });
        const acc = rules.bankAccount(p.bankAccount);
        if (acc) c.addIssue({ code: z.ZodIssueCode.custom, path: ['bankAccount'], message: acc });
        const ifsc = rules.ifsc(p.ifsc);
        if (ifsc) c.addIssue({ code: z.ZodIssueCode.custom, path: ['ifsc'], message: ifsc });
      }
      if (p.upiId) {
        const upi = rules.upiId(p.upiId);
        if (upi) c.addIssue({ code: z.ZodIssueCode.custom, path: ['upiId'], message: upi });
      }
      if (p.showUpiQr && !p.upiId) c.addIssue({ code: z.ZodIssueCode.custom, path: ['upiId'], message: 'Add a UPI ID to print the QR code' });
    }),
  taxes: z
    .object({
      composition: z.boolean(),
      compositionRateBp: z.union([z.literal(100), z.literal(500), z.literal(600)]).nullable(),
      pricesIncludeTax: z.boolean(),
      defaultGstRateBp: z.number().int().refine((v) => (GST_RATES_BP as readonly number[]).includes(v), 'Choose a valid GST rate'),
      hsnDigits: z.union([z.literal(4), z.literal(6)]),
      reverseCharge: z.boolean(),
      roundOff: z.boolean().optional(),
      eInvoicing: z.boolean().optional(),
    })
    .superRefine((t, c) => {
      if (t.composition && !t.compositionRateBp) c.addIssue({ code: z.ZodIssueCode.custom, path: ['compositionRateBp'], message: 'Choose your composition rate' });
    }),
  inventory: z.object({
    blockNegative: z.boolean(),
    adjustmentApprovalPaise: z.number().int().min(0, 'Enter 0 or more').max(10_000_000_000),
    backdateDays: z.number().int().min(0, 'Enter 0 to 31').max(31, 'Enter 0 to 31'),
    valuation: z.enum(['average', 'fifo']),
    nearExpiryDays: z.number().int().min(1, 'Enter 1 to 365').max(365, 'Enter 1 to 365'),
    purchaseOrders: z.boolean(),
  }),
  finance: z.object({
    receiptRequiredAbovePaise: z.number().int().min(0, 'Enter 0 or more').max(10_000_000_000).nullable(),
    lockedUpTo: DateStr.refine((d) => d < todayIST(), 'Choose a day before today').nullable(),
  }),
  sales: z.object({
    quotationValidDays: z.number().int().min(1, 'Enter 1 to 365').max(365, 'Enter 1 to 365'),
    deliveryDays: z.number().int().min(0, 'Enter 0 to 365').max(365, 'Enter 0 to 365'),
    invoiceDueDays: z.number().int().min(0, 'Enter 0 to 365').max(365, 'Enter 0 to 365').nullable(),
    creditLimit: z.enum(['block', 'allow']),
  }),
  purchase: z.object({
    billDueDays: z.number().int().min(0, 'Enter 0 to 365').max(365, 'Enter 0 to 365').nullable(),
    poExpectedDays: z.number().int().min(0, 'Enter 0 to 365').max(365, 'Enter 0 to 365').nullable(),
  }),
  items: z.object({
    defaultUnit: z.string().trim().min(1, 'Choose a unit').max(20, 'Up to 20 characters'),
    trackStock: z.boolean(),
    lowStockLevel: z.number().min(0, 'Enter 0 or more').max(1_000_000_000).nullable(),
  }),
  tasks: z.object({
    defaultPriority: z.enum(['low', 'medium', 'high', 'urgent']),
    labels: z
      .array(z.string().trim().min(1, 'A label needs a name').max(30, 'Up to 30 characters'))
      .max(30, 'Up to 30 labels')
      // The same label twice (any case) is kept once, as first typed
      .transform((l) => l.filter((x, i) => l.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)),
    dueReminder: z.enum(['off', 'due_day', 'day_before']),
  }),
  branding: z.object({
    brandColor: z.string().superRefine((v, c) => {
      const message = brandColorError(v);
      if (message) c.addIssue({ code: z.ZodIssueCode.custom, message });
    }),
    theme: z.enum(['light', 'dark', 'system']),
    font: z.enum(['inter', 'manrope', 'plex', 'source']),
    density: z.enum(['comfortable', 'compact']),
  }),
} satisfies Record<keyof WorkspacePreferences, z.ZodTypeAny>;
export type PreferenceSection = keyof typeof PREFERENCE_SCHEMAS;

export const readProfile = (t: { profile: unknown }) => (t.profile ?? {}) as WorkspaceProfile;
export const readSetup = (t: { onboarding: unknown }) => (((t.onboarding ?? {}) as { setup?: SetupState }).setup ?? { steps: {} }) as SetupState;

export async function getWorkspace(tenantId: string) {
  const t = await getTenant(tenantId);
  return { profile: readProfile(t), preferences: withDefaults(t.preferences, t.profile), setup: readSetup(t) };
}

export async function updateProfile(tenantId: string, patch: z.infer<typeof ProfileInput>) {
  const t = await getTenant(tenantId);
  const before = readProfile(t);
  const profile = { ...before, ...patch };
  await db().tenant.update({ where: { id: tenantId }, data: { profile: profile as Prisma.InputJsonValue } });
  await audit({ action: 'tenant.profile.update', entity: 'tenant', entityId: tenantId, before, after: patch });
  return profile;
}

/**
 * Update one preferences section (fields not sent keep their value). Other keys stored in
 * preferences (security, notifications) are kept. Bank numbers are masked in the audit log.
 */
export async function updatePreferences<S extends PreferenceSection>(tenantId: string, section: S, input: unknown) {
  const current = await getTenant(tenantId);
  const merged = { ...withDefaults(current.preferences)[section], ...((input && typeof input === 'object' ? input : {}) as object) };
  const parsed = PREFERENCE_SCHEMAS[section].safeParse(merged);
  // The cost method is chosen once: changing it after stock has moved would mix two costings
  if (section === 'inventory' && parsed.success && (parsed.data as { valuation: string }).valuation !== withDefaults(current.preferences).inventory.valuation && (await db().stockMove.count({ where: { tenantId } }))) {
    throw new AppError('CONFLICT', 'The cost method is fixed once stock has moved.', { fields: { valuation: 'Fixed after the first stock entry' } });
  }
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join('.') || '_'] = issue.message;
    throw new AppError('VALIDATION_FAILED', 'Some fields are invalid.', { fields });
  }
  const prefs = withDefaults(current.preferences);
  const before = prefs[section];
  const next = { ...prefs, [section]: parsed.data } as WorkspacePreferences;
  const stored = { ...((current.preferences ?? {}) as object), [section]: parsed.data };
  await db().tenant.update({ where: { id: tenantId }, data: { preferences: stored as Prisma.InputJsonValue } });
  const mask = (v: unknown) => (section === 'payments' ? { ...(v as object), bankAccount: String((v as { bankAccount?: string }).bankAccount ?? '').replace(/.(?=.{4})/g, '•') } : v);
  await audit({ action: `tenant.preferences.${section}`, entity: 'tenant', entityId: tenantId, before: mask(before), after: mask(parsed.data) });
  return next;
}

/**
 * Start the current FY's invoice series at `n` (businesses moving from another tool).
 * Only while no invoice has been numbered in this financial year.
 */
export async function setInvoiceStart(tenantId: string, n: number) {
  const t = await getTenant(tenantId);
  const fy = financialYear(new Date(), t.fyStartMonth);
  const prefs = withDefaults(t.preferences);
  const prefix = prefs.documents.invoicePrefix.replace(/\{FY\}/g, fy);
  const used = await db().$queryRaw<{ next_no: number }[]>`SELECT next_no FROM tenant_sequences WHERE tenant_id = ${tenantId}::uuid AND doc_type = 'invoice' AND fy = ${fy}`;
  if (used[0] && used[0].next_no > 1) {
    const message = `Invoices are already numbered this year (next is ${used[0].next_no}).`;
    throw new AppError('VALIDATION_FAILED', message, { fields: { invoiceStartAt: message } });
  }
  await db().$executeRaw`INSERT INTO tenant_sequences (tenant_id, doc_type, fy, prefix, next_no) VALUES (${tenantId}::uuid, 'invoice', ${fy}, ${prefix}, ${n})
    ON CONFLICT (tenant_id, doc_type, fy) DO UPDATE SET next_no = ${n}, prefix = ${prefix}`;
  await audit({ action: 'tenant.sequence.start', entity: 'tenant', entityId: tenantId, after: { docType: 'invoice', fy, startAt: n } });
}

const SERIES = [
  { docType: 'invoice', label: 'Tax invoice', prefixKey: 'invoicePrefix' },
  { docType: 'quotation', label: 'Quotation', prefixKey: 'quotationPrefix' },
  { docType: 'receipt', label: 'Receipt', prefixKey: 'receiptPrefix' },
  { docType: 'credit_note', label: 'Credit note', prefixKey: 'creditNotePrefix' },
  { docType: 'sales_order', label: 'Sales order', prefixKey: 'salesOrderPrefix' },
  { docType: 'delivery_challan', label: 'Delivery challan', prefixKey: 'deliveryChallanPrefix' },
  { docType: 'debit_note', label: 'Debit note', prefixKey: 'debitNotePrefix' },
  { docType: 'purchase_order', label: 'Purchase order', prefixKey: 'purchaseOrderPrefix' },
  { docType: 'goods_receipt', label: 'Goods receipt (GRN)', prefixKey: 'goodsReceiptPrefix' },
  { docType: 'purchase_bill', label: 'Purchase bill', prefixKey: 'purchaseBillPrefix' },
  { docType: 'purchase_return', label: 'Purchase return', prefixKey: 'purchaseReturnPrefix' },
  { docType: 'supplier_payment', label: 'Payment to supplier', prefixKey: 'supplierPaymentPrefix' },
  { docType: 'expense', label: 'Expense', prefixKey: 'expensePrefix' },
  { docType: 'income', label: 'Other income', prefixKey: 'incomePrefix' },
  { docType: 'fin_transfer', label: 'Transfer between accounts', prefixKey: 'transferPrefix' },
  { docType: 'journal', label: 'Journal entry', prefixKey: 'journalPrefix' },
] as const;
export type SeriesType = (typeof SERIES)[number]['docType'];

/** The last number actually given to a document in this series and year (not just next − 1). */
async function lastIssued(docType: SeriesType, fy: string, usedPrefix: string) {
  if (docType === 'receipt') {
    const p = await db().payment.findFirst({ where: { number: { startsWith: usedPrefix }, reversesId: null }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  if (docType === 'supplier_payment') {
    const p = await db().supplierPayment.findFirst({ where: { number: { startsWith: usedPrefix }, reversesId: null }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  if (docType === 'expense') {
    const p = await db().expense.findFirst({ where: { number: { startsWith: usedPrefix } }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  if (docType === 'income') {
    const p = await db().income.findFirst({ where: { number: { startsWith: usedPrefix } }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  if (docType === 'journal') {
    const p = await db().journal.findFirst({ where: { number: { startsWith: usedPrefix } }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  if (docType === 'fin_transfer') {
    const p = await db().finTransfer.findFirst({ where: { number: { startsWith: usedPrefix } }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  if (docType === 'purchase_order' || docType === 'goods_receipt' || docType === 'purchase_bill' || docType === 'purchase_return') {
    const p = await db().purchaseDocument.findFirst({ where: { kind: docType, fy }, orderBy: { createdAt: 'desc' }, select: { number: true } });
    return p?.number ?? null;
  }
  const d = await db().salesDocument.findFirst({
    where: { kind: docType, fy, number: { not: null } },
    orderBy: docType === 'invoice' ? { issuedAt: 'desc' } : { createdAt: 'desc' },
    select: { number: true },
  });
  return d?.number ?? null;
}
const counterOf = (number: string | null) => (number ? Number(/(\d+)$/.exec(number)?.[1] ?? 0) : 0);

/** Settings › Documents: each series this financial year — prefix, next number, last issued. */
export async function listSequences(tenantId: string) {
  const t = await getTenant(tenantId);
  const fy = financialYear(new Date(), t.fyStartMonth);
  const prefs = withDefaults(t.preferences);
  const rows = await db().$queryRaw<{ doc_type: string; prefix: string; next_no: number }[]>`SELECT doc_type, prefix, next_no FROM tenant_sequences WHERE tenant_id = ${tenantId}::uuid AND fy = ${fy}`;
  const data = [];
  for (const s of SERIES) {
    const row = rows.find((r) => r.doc_type === s.docType);
    const used = row?.prefix ?? prefs.documents[s.prefixKey].replace(/\{FY\}/g, fy);
    const last = await lastIssued(s.docType, fy, used);
    data.push({ docType: s.docType, label: s.label, prefix: prefs.documents[s.prefixKey], nextNo: row?.next_no ?? 1, lastIssued: last, minNext: counterOf(last) + 1 });
  }
  return { fy, data };
}

/** Raise the next number of a series (moving from another tool). Never below the last issued. */
export async function setNextNumber(tenantId: string, docType: SeriesType, nextNo: number) {
  const t = await getTenant(tenantId);
  const fy = financialYear(new Date(), t.fyStartMonth);
  const s = SERIES.find((x) => x.docType === docType)!;
  const prefix = withDefaults(t.preferences).documents[s.prefixKey].replace(/\{FY\}/g, fy);
  const rows = await db().$queryRaw<{ next_no: number; prefix: string }[]>`SELECT next_no, prefix FROM tenant_sequences WHERE tenant_id = ${tenantId}::uuid AND doc_type = ${docType} AND fy = ${fy} FOR UPDATE`;
  const current = rows[0]?.next_no ?? 1;
  // Raise freely; lower only down to just after the last number really issued (never reuse one)
  const last = await lastIssued(docType, fy, rows[0]?.prefix ?? prefix);
  const floor = counterOf(last) + 1;
  if (nextNo < floor) {
    const message = `Next number can't be lower than ${String(floor).padStart(4, '0')} — ${last} is already issued.`;
    throw new AppError('VALIDATION_FAILED', message, { fields: { nextNo: message } });
  }
  if (`${prefix}${String(nextNo).padStart(4, '0')}`.length > 16) {
    const message = 'Prefix plus number must stay within 16 characters (GST rule)';
    throw new AppError('VALIDATION_FAILED', message, { fields: { nextNo: message } });
  }
  await db().$executeRaw`INSERT INTO tenant_sequences (tenant_id, doc_type, fy, prefix, next_no) VALUES (${tenantId}::uuid, ${docType}, ${fy}, ${prefix}, ${nextNo})
    ON CONFLICT (tenant_id, doc_type, fy) DO UPDATE SET next_no = ${nextNo}, prefix = ${prefix}`;
  await audit({ action: 'tenant.sequence.next', entity: 'tenant', entityId: tenantId, before: { docType, fy, nextNo: current }, after: { docType, fy, nextNo } });
  return listSequences(tenantId);
}

// ── Setup wizard ──

const STEP_KEYS = SETUP_STEPS.map((s) => s.key) as [SetupStepKey, ...SetupStepKey[]];
export const SetupPatch = z.object({
  step: z.enum(STEP_KEYS).optional(),
  state: z.enum(['done', 'skipped']).optional(),
  action: z.enum(['defer', 'complete', 'dismiss_card', 'reopen']).optional(),
});

export async function updateSetup(tenantId: string, patch: z.infer<typeof SetupPatch>) {
  const t = await getTenant(tenantId);
  const setup: SetupState = { ...readSetup(t), steps: { ...readSetup(t).steps } };
  const now = new Date().toISOString();
  if (patch.step && patch.state) {
    // "skipped" never overwrites "done" (a step finished in Settings stays finished)
    if (!(patch.state === 'skipped' && setup.steps[patch.step] === 'done')) setup.steps[patch.step] = patch.state;
  }
  if (patch.action === 'defer') setup.deferredAt = now;
  if (patch.action === 'complete') setup.completedAt = now;
  if (patch.action === 'dismiss_card') setup.cardDismissedAt = now;
  if (patch.action === 'reopen') {
    setup.cardDismissedAt = null;
    setup.completedAt = null;
  }
  await db().$executeRaw`UPDATE tenants SET onboarding = onboarding || jsonb_build_object('setup', ${JSON.stringify(setup)}::jsonb) WHERE id = ${tenantId}::uuid`;
  return setup;
}

// ── Provisioning (loading screen) ──

/** Consumers of tenant.created, in the order the loading screen shows them. */
const PROVISIONING_CONSUMERS: { key: 'template' | 'catalog'; consumer: string }[] = [
  { key: 'template', consumer: 'config.apply-template' },
  { key: 'catalog', consumer: 'catalog.seed-template' },
];

export async function provisioningStatus(tenantId: string, labels: { template: string; catalog: string }): Promise<ProvisioningStatus> {
  return withPlatform(async () => {
    const evt = await db().outboxEvent.findFirst({ where: { tenantId, type: 'tenant.created' }, orderBy: { occurredAt: 'asc' } });
    const tenant = await db().tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { createdAt: true, configAppliedAt: true } });
    const done = evt
      ? new Set((await db().processedEvent.findMany({ where: { eventId: evt.id, consumer: { in: PROVISIONING_CONSUMERS.map((c) => c.consumer) } } })).map((p) => p.consumer))
      : new Set<string>();
    // Tenants created before the outbox existed: treat as ready when config is applied
    const isDone = (key: 'template' | 'catalog') =>
      !evt ? !!tenant.configAppliedAt : done.has(PROVISIONING_CONSUMERS.find((c) => c.key === key)!.consumer) || (key === 'template' && !!tenant.configAppliedAt);
    const failed = !!evt?.lastError && !PROVISIONING_CONSUMERS.every((c) => isDone(c.key));
    const order = ['template', 'catalog'] as const;
    const firstOpen = order.find((k) => !isDone(k));

    const steps: ProvisioningStatus['steps'] = [
      { key: 'business', label: 'Creating your business', state: 'done' },
      { key: 'roles', label: 'Setting up roles and access', state: 'done' },
      ...order.map((k) => ({
        key: k,
        label: labels[k],
        state: isDone(k) ? ('done' as const) : k === firstOpen ? (failed ? ('failed' as const) : ('running' as const)) : ('waiting' as const),
      })),
    ];
    const ready = order.every(isDone);
    steps.push({ key: 'dashboard', label: 'Getting your dashboard ready', state: ready ? 'done' : 'waiting' });
    return {
      state: ready ? 'ready' : failed ? 'failed' : 'running',
      steps,
      reference: failed && evt ? `PRV-${evt.id.slice(-8).toUpperCase()}` : null,
      startedAt: tenant.createdAt.toISOString(),
    };
  });
}

/** Re-queue the tenant.created event; finished consumers are skipped (processed_events). */
export async function retryProvisioning(tenantId: string) {
  return withPlatform(async () => {
    const evt = await db().outboxEvent.findFirst({ where: { tenantId, type: 'tenant.created' }, orderBy: { occurredAt: 'asc' } });
    if (!evt) return { requeued: false };
    await db().outboxEvent.update({ where: { id: evt.id }, data: { publishedAt: null, attempts: 0, lastError: null } });
    return { requeued: true };
  });
}

// ── Sample data (setup wizard "Try with sample data", Settings › Data) ──

const SAMPLE_NAMES = [
  'Meera Kulkarni', 'Rohan Desai', 'Sana Shaikh', 'Vikram Iyer', 'Ananya Reddy', 'Arjun Mehta', 'Kavya Nair', 'Rahul Bansal', 'Priya Menon', 'Imran Khan',
  'Neha Joshi', 'Aditya Rao', 'Fatima Siddiqui', 'Karan Malhotra', 'Pooja Verma', 'Siddharth Jain', 'Riya Shah', 'Manish Gupta', 'Lakshmi Pillai', 'Harpreet Singh',
];

/** Adds 20 sample customers (tagged, no phone numbers) unless sample data already exists. */
export async function addSampleData(tenantId: string, userId: string) {
  if (await db().contact.count({ where: { isSample: true } })) return { created: 0, alreadyThere: true };
  const created = await db().contact.createMany({
    data: SAMPLE_NAMES.map((name, i) => ({
      tenantId, type: 'customer' as const, name, email: `sample-${i + 1}@example.com`, isSample: true,
      notes: 'Sample customer — remove it from Settings › Data', ownerId: userId, createdBy: userId,
    })),
  });
  await audit({ action: 'tenant.sample_data.add', entity: 'tenant', entityId: tenantId, after: { contacts: created.count } });
  return { created: created.count, alreadyThere: false };
}

/** Removes sample records; ones already used on a document are kept and untagged. */
export async function removeSampleData(tenantId: string) {
  const samples = await db().contact.findMany({ where: { isSample: true }, select: { id: true } });
  const used = new Set(
    (await db().salesDocument.findMany({ where: { contactId: { in: samples.map((s) => s.id) } }, select: { contactId: true } })).map((d) => d.contactId),
  );
  const removable = samples.filter((s) => !used.has(s.id)).map((s) => s.id);
  if (removable.length) await db().contact.deleteMany({ where: { id: { in: removable } } });
  if (used.size) await db().contact.updateMany({ where: { id: { in: [...used].filter(Boolean) as string[] } }, data: { isSample: false } });
  await audit({ action: 'tenant.sample_data.remove', entity: 'tenant', entityId: tenantId, after: { removed: removable.length, kept: used.size } });
  return { removed: removable.length, kept: used.size };
}

export async function sampleDataStatus() {
  return { contacts: await db().contact.count({ where: { isSample: true } }) };
}
