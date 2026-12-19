import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import { AppError } from '../kernel/errors';
import { newLicenceKeys, privateKeyFrom, publicKeyFrom, readDoc, signDoc } from '../kernel/licence';
import { creditsFor, costOf, DEFAULT_ROUTING, periodStart, routingError } from '../contracts/ai';
import { candidates, recordFailure, resetHealth } from '../modules/ai/routing';
import { parseSseLine } from '../modules/ai/providers/openaiCompatible';
import { estimateTokens } from '../modules/ai/gateway';
import { wavSeconds } from '../modules/ai/voice';
import { WriteInput, readDraft } from '../modules/ai/writing';
import { DigestInput } from '../modules/ai/digest';
import { reserve, settle, walletSummary } from '../modules/ai/wallet';
import { effectiveQuality, featureOn } from '../modules/ai/settings';
import { expandGrants, ROLES } from '../contracts/roles';

class Rollback extends Error {}
async function rolledBack(fn: () => Promise<void>) {
  try {
    await withPlatform(async () => { await fn(); throw new Rollback(); }, { kind: 'platform' }, { timeoutMs: 120_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}
afterAll(() => prisma.$disconnect());

describe('AI credits and routing', () => {
  it('turns cost into credits: ₹ × markup ÷ ₹0.10, rounded up, at least 1', () => {
    // 6,000 in + 600 out on gpt-oss-120b ($0.05 / $0.25 per 1M) = $0.00045 → ₹0.0396 × 2 → 1 credit
    expect(creditsFor(costOf({ costIn: 0.05, costOut: 0.25 }, 6000, 600), 88, 2)).toBe(1);
    // Gemini 2.5 Flash: $0.0033 → ₹0.29 × 2 = ₹0.58 → 6 credits
    expect(creditsFor(costOf({ costIn: 0.3, costOut: 2.5 }, 6000, 600), 88, 2)).toBe(6);
    expect(creditsFor(0, 88, 2)).toBe(1);
  });

  it('starts the credit period on the billing day, or the 1st', () => {
    expect(periodStart('2026-12-01', null)).toBe('2026-12-01');
    expect(periodStart('2026-12-20', 15)).toBe('2026-12-15');
    expect(periodStart('2026-12-10', 15)).toBe('2026-11-15');
    expect(periodStart('2027-01-05', 31)).toBe('2026-12-31');
    expect(periodStart('2027-02-28', 31)).toBe('2027-02-28');
    expect(periodStart('2027-03-05', 31)).toBe('2027-02-28');
  });

  it('the built-in routing is valid and keeps free and paid models apart', () => {
    expect(routingError(DEFAULT_ROUTING)).toBeNull();
    const bad = structuredClone(DEFAULT_ROUTING);
    bad.profiles['chat.fast']!.economy = ['or/gemma-4-31b-free'];
    expect(routingError(bad)).toMatch(/free model/);
    expect(routingError({ ...DEFAULT_ROUTING, providers: [{ ...DEFAULT_ROUTING.providers[0], keyRef: 'sk-or-v1-abc' }] })).toMatch(/environment variable/);
    expect(routingError({ ...DEFAULT_ROUTING, typ: 'x' })).toMatch(/Not an AHEAD/);
  });

  it('picks models by quality and never sends paid plans to models that may train, unless allowed', () => {
    resetHealth();
    const base = { allowFreeModels: false, indiaOnly: false };
    expect(candidates(DEFAULT_ROUTING, 'chat.fast', { ...base, quality: 'economy' }).map((c) => c.model.key)).toEqual(['or/gpt-oss-120b', 'or/deepseek-flash']);
    expect(candidates(DEFAULT_ROUTING, 'chat.fast', { ...base, quality: 'free' }).every((c) => c.model.free)).toBe(true);
    expect(candidates(DEFAULT_ROUTING, 'chat.fast', { ...base, quality: 'economy', allowFreeModels: true }).at(-1)!.model.free).toBe(true);
    expect(candidates(DEFAULT_ROUTING, 'chat.fast', { ...base, quality: 'economy', indiaOnly: true })).toEqual([]);
    // Speech: only models that hear audio, and none at the free level
    expect(candidates(DEFAULT_ROUTING, 'stt.default', { ...base, quality: 'economy', needsAudio: true }).map((c) => c.model.key)).toEqual(['or/gemini-2.5-flash-lite']);
    expect(candidates(DEFAULT_ROUTING, 'stt.default', { ...base, quality: 'free', needsAudio: true })).toEqual([]);
    expect(candidates(DEFAULT_ROUTING, 'chat.fast', { ...base, quality: 'economy', needsAudio: true })).toEqual([]);
  });

  it('writing help needs a record or text, and the summary hour stays in the morning', () => {
    expect(WriteInput.safeParse({ purpose: 'payment_reminder' }).success).toBe(false);
    expect(WriteInput.safeParse({ purpose: 'improve' }).success).toBe(false);
    expect(WriteInput.parse({ purpose: 'reply', text: 'Kab aayega?' })).toMatchObject({ tone: 'polite', language: 'english', channel: 'email' });
    expect(DigestInput.safeParse({ on: true, hour: 14 }).success).toBe(false);
    expect(DigestInput.parse({ on: true })).toEqual({ on: true, hour: 8 });
  });

  it('reads AI drafts in the shapes models send', () => {
    expect(readDraft('{"subject":"Hi","message":"Line 1\\nLine 2"}')).toEqual({ subject: 'Hi', message: 'Line 1\nLine 2' });
    expect(readDraft('```json\n{"message":"ok"}\n```')).toEqual({ subject: undefined, message: 'ok' });
    // A raw line break inside the JSON string
    expect(readDraft('Sure:\n{"message":"a\nb"}')?.message).toBe('a\nb');
    // Bad JSON with the fields still readable
    expect(readDraft('{"subject":"Hi", "message":"Pay \\"now\\"\\nThanks",}')).toEqual({ subject: 'Hi', message: 'Pay "now"\nThanks' });
    expect(readDraft('{"subject":"Hi","message":"cut off here')).toBeNull();
    expect(readDraft('Namaste, payment pending hai.')).toEqual({ message: 'Namaste, payment pending hai.' });
  });

  it('voice: reads WAV length and counts audio tokens by size', () => {
    const wav = (seconds: number) => {
      const data = 32_000 * seconds;
      const b = Buffer.alloc(44 + data);
      b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8, 'ascii');
      b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16_000, 24); b.writeUInt32LE(32_000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
      b.write('data', 36, 'ascii'); b.writeUInt32LE(data, 40);
      return b;
    };
    expect(wavSeconds(wav(3))).toBe(3);
    expect(wavSeconds(Buffer.from('not a wav file at all, just some text here....'))).toBeNull();
    const t = estimateTokens([{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: wav(10).toString('base64'), format: 'wav' } }] }]);
    expect(t).toBeGreaterThan(300);
    expect(t).toBeLessThan(500);
  });

  it('rests a model after 5 failures in a minute', () => {
    resetHealth();
    for (let i = 0; i < 5; i++) recordFailure('or/gpt-oss-120b');
    expect(candidates(DEFAULT_ROUTING, 'chat.fast', { quality: 'economy', allowFreeModels: false, indiaOnly: false }).map((c) => c.model.key)).toEqual(['or/deepseek-flash']);
    resetHealth();
  });

  it('accepts only a routing config signed with the licence key', () => {
    const keys = newLicenceKeys();
    const token = signDoc(DEFAULT_ROUTING, privateKeyFrom(keys.privateKey));
    expect(readDoc(token, publicKeyFrom(keys.publicKey))).toEqual(DEFAULT_ROUTING);
    expect(() => readDoc(token, publicKeyFrom(newLicenceKeys().publicKey))).toThrow(/not issued by AHEAD/);
  });

  it('reads streamed tokens, usage and errors', () => {
    expect(parseSseLine(': OPENROUTER PROCESSING')).toBeNull();
    expect(parseSseLine('data: [DONE]')).toBeNull();
    expect(parseSseLine('data: {"choices":[{"delta":{"content":"Namaste"}}]}')).toEqual({ token: 'Namaste', usage: undefined });
    expect(parseSseLine('data: {"choices":[],"usage":{"prompt_tokens":40,"completion_tokens":12,"cost":0.00001}}')!.usage).toEqual({ tokensIn: 40, tokensOut: 12, costUsd: 0.00001 });
    expect(parseSseLine('data: {"error":{"message":"Rate limit"}}')).toEqual({ error: 'Rate limit' });
    expect(estimateTokens([{ role: 'user', content: 'x'.repeat(300) }])).toBe(109);
  });

  it('owner settings: features on unless switched off; the plan decides the level', () => {
    expect(featureOn({ features: {} }, 'assistant')).toBe(true);
    expect(featureOn({ features: { voice: false } }, 'voice')).toBe(false);
    // A level saved before 19 Dec 2026 ("best") falls back to the plan's one level
    expect(effectiveQuality('best', ['economy'])).toBe('economy');
    expect(effectiveQuality('economy', ['free'])).toBe('free');
  });

  it('gives AI to working roles, settings only to Owner and Admin', () => {
    const grants = (key: string) => expandGrants(ROLES.find((r) => r.key === key)!);
    expect(grants('sales_person').get('ai.assistant.create')).toBe('own');
    expect(grants('sales_person').has('ai.settings.edit')).toBe(false);
    expect(grants('viewer').has('ai.settings.view')).toBe(false);
    expect(grants('admin').get('ai.settings.edit')).toBe('all');
    expect(grants('employee').has('ai.assistant.create')).toBe(false);
  });
});

describe('AI wallet', () => {
  async function prepare() {
    const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
    const owner = await db().user.create({ data: { name: 'Owner', email: `ai-${n}@example.test`, mobile: `+917${n}` } });
    const staff = await db().user.create({ data: { name: 'Staff', email: `ais-${n}@example.test`, mobile: `+918${n}` } });
    const tenant = await db().tenant.create({ data: { name: `AI ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09' } });
    const ownerRole = (await prisma.role.findFirstOrThrow({ where: { key: 'owner', tenantId: null }, select: { id: true } })).id;
    const staffRole = (await prisma.role.findFirstOrThrow({ where: { key: 'staff', tenantId: null }, select: { id: true } })).id;
    await db().tenantMember.create({ data: { tenantId: tenant.id, userId: owner.id, roleId: ownerRole, status: 'active' } });
    await db().tenantMember.create({ data: { tenantId: tenant.id, userId: staff.id, roleId: staffRole, status: 'active' } });
    return { tenantId: tenant.id, owner: owner.id, staff: staff.id, ownerRole, staffRole };
  }
  const base = { period: '2026-12-01', allowance: 100, personCapPct: 20, feature: 'test', profile: 'chat.fast', quality: 'economy', promptVersion: 'test@1' };

  it('reserves, charges only what was used, releases the rest, and keeps the ledger', async () => {
    await rolledBack(async () => {
      const t = await prepare();
      const r = await reserve({ ...base, tenantId: t.tenantId, userId: t.owner, roleId: t.ownerRole, credits: 10 });
      let w = await walletSummary(t.tenantId, t.owner, t.ownerRole, base.period, 100, 20);
      expect(w).toMatchObject({ used: 0, reserved: 10, left: 90 });
      await settle(r.id, { status: 'ok', credits: 3, modelKey: 'or/gpt-oss-120b', tokensIn: 100, tokensOut: 20 });
      w = await walletSummary(t.tenantId, t.owner, t.ownerRole, base.period, 100, 20);
      expect(w).toMatchObject({ used: 3, reserved: 0, left: 97, mine: { used: 3, cap: 100 } });
      // Settling twice changes nothing
      await settle(r.id, { status: 'ok', credits: 9 });
      expect((await walletSummary(t.tenantId, t.owner, t.ownerRole, base.period, 100, 20)).used).toBe(3);
      // Charged more than held → only what was held
      const r2 = await reserve({ ...base, tenantId: t.tenantId, userId: t.owner, roleId: t.ownerRole, credits: 2 });
      await settle(r2.id, { status: 'ok', credits: 50 });
      const ledger = await db().usageLedger.findMany({ where: { tenantId: t.tenantId }, orderBy: { createdAt: 'asc' } });
      expect(ledger.map((l) => `${l.kind}:${l.amount}`)).toEqual(['reserve:10', 'settle:3', 'release:7', 'reserve:2', 'settle:2']);
    });
  });

  it('uses extra credits after the plan credits, and carries what is left to the next month', async () => {
    await rolledBack(async () => {
      const t = await prepare();
      const owner = { ...base, tenantId: t.tenantId, userId: t.owner, roleId: t.ownerRole };
      // Last month took 30 past its 100 plan credits, out of 50 extra
      await db().usageWallet.create({ data: { tenantId: t.tenantId, meter: 'ai_credits', periodStart: new Date('2026-11-01'), allowance: 150, baseAllowance: 100, used: 130 } });
      let w = await walletSummary(t.tenantId, t.owner, t.ownerRole, base.period, 100, 20, 50);
      expect(w).toMatchObject({ allowance: 120, left: 120, plan: { allowance: 100, left: 100 }, extra: { available: 20, left: 20 } });
      // Without extra credits the plan's 100 is the limit
      await expect(reserve({ ...owner, credits: 101 })).rejects.toThrow(/used up|are left/);
      const r = await reserve({ ...owner, extraCredits: 50, credits: 115 });
      await settle(r.id, { status: 'ok', credits: 115 });
      w = await walletSummary(t.tenantId, t.owner, t.ownerRole, base.period, 100, 20, 50);
      expect(w).toMatchObject({ used: 115, left: 5, plan: { left: 0 }, extra: { left: 5 } });
      await expect(reserve({ ...owner, extraCredits: 50, credits: 6 })).rejects.toThrow(/used up|are left/);
    });
  });

  it('refuses past the business credits, the default 20% share and a role cap', async () => {
    await rolledBack(async () => {
      const t = await prepare();
      const staff = { ...base, tenantId: t.tenantId, userId: t.staff, roleId: t.staffRole };
      // Staff gets 20% of 100 by default
      await expect(reserve({ ...staff, credits: 21 })).rejects.toThrow(/your share/);
      await reserve({ ...staff, credits: 20 });
      await expect(reserve({ ...staff, credits: 1 })).rejects.toThrow(/your share/);
      // The owner can raise one person's cap, but not past the business's credits
      await db().aiQuotaRule.create({ data: { tenantId: t.tenantId, userId: t.staff, monthlyCap: 1000 } });
      await expect(reserve({ ...staff, credits: 81 })).rejects.toThrow(/81 AI credits and 80 are left/);
      // A whole-role cap
      await db().aiQuotaRule.create({ data: { tenantId: t.tenantId, roleId: t.staffRole, monthlyCap: 25 } });
      await expect(reserve({ ...staff, credits: 6 })).rejects.toThrow(/Your role/);
    });
  });

  it('allows at most 5 calls running at once per business', async () => {
    await rolledBack(async () => {
      const t = await prepare();
      for (let i = 0; i < 5; i++) await reserve({ ...base, tenantId: t.tenantId, userId: t.owner, roleId: t.ownerRole, credits: 1 });
      const err = await reserve({ ...base, tenantId: t.tenantId, userId: t.owner, roleId: t.ownerRole, credits: 1 }).catch((e) => e);
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('RATE_LIMITED');
      expect(randomUUID()).toBeTruthy();
    });
  });
});
