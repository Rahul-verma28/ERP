import { z } from 'zod';
import type { AiSettings } from '@prisma/client';
import { db } from '../../kernel/db';
import { AppError } from '../../kernel/errors';
import { todayIST } from '../../kernel/gst';
import type { TenantCtx } from '../../kernel/context';
import { AI_FEATURES, licenceAi, periodStart, type AiCaller, type AiFeature, type AiQuality, type LicenceAi } from '../../contracts/ai';
import { getEntitlements } from '../licensing/entitlements';
import { heldLicence } from '../licensing/service';
import { audit } from '../audit/service';

// Settings → AI, and the three-layer check before any AI call: the plan allows it (licence),
// the owner switched it on, and the feature is on. Roles are checked by the route's permission.

/** Shown to the owner when switching AI on; agreeing is recorded (DPDP notice) */
export const AI_NOTICE_VERSION = 'ai-notice-2026-12';
export const AI_NOTICE =
  'When AI is on, the question you ask and the business records needed to answer it are sent to the AI provider chosen by AHEAD, ' +
  'only to produce the answer. Providers used for paid plans may not train on your data. Bank, PAN, Aadhaar and card numbers are never sent. ' +
  'Free models, if you allow them, may keep prompts under their own terms. You can switch AI off at any time.';

/** What the plan allows; licences issued before the AI block carry only limits.aiCredits */
export async function planAi(tenantId: string): Promise<LicenceAi & { anchorDay: number | null }> {
  const held = await heldLicence(tenantId);
  const l = held?.licence;
  const anchorDay = l?.periodEnd ? Number(l.periodEnd.slice(8, 10)) || null : null;
  // Every feature and one level whatever an older licence listed: credits are the only limit
  if (l?.ai) return { ...licenceAi(l.ai.creditsPerMonth, !(l.ai.qualities ?? []).some((q) => q !== 'free'), l.ai.extraCredits ?? 0), anchorDay };
  return { ...licenceAi(l?.limits.aiCredits ?? 0, !l || l.plan.key === 'free'), anchorDay };
}

export const currentPeriod = (anchorDay: number | null) => periodStart(todayIST(), anchorDay);

export async function readSettings(tenantId: string): Promise<AiSettings> {
  const row = await db().aiSettings.findUnique({ where: { tenantId } });
  return row ?? ({ tenantId, enabled: false, consentedAt: null, consentedBy: null, features: {}, quality: 'economy', allowFreeModels: false, hideAmounts: true, indiaOnly: false, historyDays: 90, personCapPct: 20, alerts: true, version: 0, updatedAt: new Date(0) } as AiSettings);
}

/** A feature is on unless the owner switched it off */
export const featureOn = (s: Pick<AiSettings, 'features'>, f: AiFeature) => (s.features as Record<string, boolean>)[f] !== false;

/** The quality the business asked for if the plan has it, else the plan's first */
export const effectiveQuality = (wanted: string, allowed: AiQuality[]): AiQuality => (allowed.includes(wanted as AiQuality) ? (wanted as AiQuality) : (allowed[0] ?? 'free'));

/** Everything an AI call needs to know about the business, or a plain refusal */
export async function aiGuard(ctx: TenantCtx, caller: AiCaller) {
  const ent = await getEntitlements(ctx.tenantId);
  if (ent.modules.ai.status !== 'active') throw new AppError('MODULE_NOT_ENTITLED', 'AI is not part of your plan.', { module: 'ai' });
  const plan = await planAi(ctx.tenantId);
  const settings = await readSettings(ctx.tenantId);
  if (!settings.enabled) throw new AppError('FEATURE_DISABLED', 'AI is switched off for this business. The owner can switch it on in Settings → AI.');
  if (caller !== 'test') {
    if (!plan.features.includes(caller)) throw new AppError('MODULE_NOT_ENTITLED', 'This AI feature is not part of your plan.', { module: 'ai', feature: caller });
    if (!featureOn(settings, caller)) throw new AppError('FEATURE_DISABLED', 'This AI feature is switched off for this business.');
  }
  return { plan, settings, quality: effectiveQuality(settings.quality, plan.qualities), period: currentPeriod(plan.anchorDay) };
}

export const SettingsInput = z
  .object({
    version: z.number().int().min(0),
    enabled: z.boolean(),
    /** Must be true when switching AI on for the first time */
    acceptNotice: z.boolean().optional(),
    features: z.record(z.enum(AI_FEATURES), z.boolean()).default({}),
    /** Ignored: the plan decides the level (kept so older screens can still save) */
    quality: z.string().max(20).optional(),
    allowFreeModels: z.boolean(),
    hideAmounts: z.boolean(),
    indiaOnly: z.boolean(),
    historyDays: z.union([z.literal(30), z.literal(90), z.literal(365)]),
    personCapPct: z.number().int().min(0).max(100),
    alerts: z.boolean(),
  })
  .strict();
export type SettingsInput = z.infer<typeof SettingsInput>;

export async function saveSettings(ctx: TenantCtx, input: SettingsInput) {
  const before = await readSettings(ctx.tenantId);
  if (before.version !== input.version) throw new AppError('VERSION_CONFLICT', 'Someone changed these settings. Reload to see the latest.');
  const plan = await planAi(ctx.tenantId);
  const firstOn = input.enabled && !before.consentedAt;
  if (firstOn && !input.acceptNotice) throw new AppError('VALIDATION_FAILED', 'Read and accept the AI notice to switch AI on.', { fields: { acceptNotice: 'Required' } });
  const { version: _v, acceptNotice: _a, quality: _q, ...rest } = input;
  const data = { ...rest, quality: plan.qualities[0] ?? 'free' };
  const consent = firstOn ? { consentedAt: new Date(), consentedBy: ctx.userId } : {};
  const after = await db().aiSettings.upsert({
    where: { tenantId: ctx.tenantId },
    create: { tenantId: ctx.tenantId, ...data, ...consent, version: 1 },
    update: { ...data, ...consent, version: { increment: 1 } },
  });
  await audit({ action: 'ai.settings.update', entity: 'ai_settings', entityId: ctx.tenantId, before: before.version ? strip(before) : null, after: { ...strip(after), noticeVersion: firstOn ? AI_NOTICE_VERSION : undefined } });
  return after;
}

const strip = (s: AiSettings) => ({ enabled: s.enabled, features: s.features, quality: s.quality, allowFreeModels: s.allowFreeModels, hideAmounts: s.hideAmounts, indiaOnly: s.indiaOnly, historyDays: s.historyDays, personCapPct: s.personCapPct, alerts: s.alerts });

// ── Credit split by role and person ──
export const QuotaInput = z.object({
  rules: z
    .array(
      z
        .object({ roleId: z.string().uuid().optional(), userId: z.string().uuid().optional(), perPerson: z.boolean().default(false), monthlyCap: z.number().int().min(0).max(10_000_000) })
        .refine((r) => !!r.roleId !== !!r.userId, 'Pick a role or a person'),
    )
    .max(200),
});

export async function listQuotas(ctx: TenantCtx) {
  return { data: await db().aiQuotaRule.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { createdAt: 'asc' } }) };
}

export async function saveQuotas(ctx: TenantCtx, input: z.infer<typeof QuotaInput>) {
  const roles = new Set(input.rules.filter((r) => r.roleId).map((r) => r.roleId!));
  const users = new Set(input.rules.filter((r) => r.userId).map((r) => r.userId!));
  if (roles.size !== input.rules.filter((r) => r.roleId).length || users.size !== input.rules.filter((r) => r.userId).length) throw new AppError('VALIDATION_FAILED', 'Each role or person can have only one cap.');
  const okRoles = await db().role.count({ where: { id: { in: [...roles] }, OR: [{ tenantId: null }, { tenantId: ctx.tenantId }] } });
  const okUsers = await db().tenantMember.count({ where: { tenantId: ctx.tenantId, userId: { in: [...users] } } });
  if (okRoles !== roles.size || okUsers !== users.size) throw new AppError('VALIDATION_FAILED', 'A role or person in the list is not in this business.');
  const before = await db().aiQuotaRule.findMany({ where: { tenantId: ctx.tenantId } });
  await db().aiQuotaRule.deleteMany({ where: { tenantId: ctx.tenantId } });
  if (input.rules.length) await db().aiQuotaRule.createMany({ data: input.rules.map((r) => ({ tenantId: ctx.tenantId, roleId: r.roleId ?? null, userId: r.userId ?? null, perPerson: r.roleId ? r.perPerson : false, monthlyCap: r.monthlyCap })) });
  await audit({ action: 'ai.quotas.update', entity: 'ai_quota_rules', entityId: ctx.tenantId, before: before.map(({ roleId, userId, perPerson, monthlyCap }) => ({ roleId, userId, perPerson, monthlyCap })), after: input.rules });
  return listQuotas(ctx);
}
