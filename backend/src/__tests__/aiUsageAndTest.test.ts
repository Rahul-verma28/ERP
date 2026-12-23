import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING, personLimit, typicalAt, typicalCost, type AiModelDef } from '../contracts/ai';
import type { TenantCtx } from '../kernel/context';
import { db, prisma, withPlatform } from '../kernel/db';
import { setTestApi, testModel } from '../modules/ai/modelTest';
import { monthUse } from '../modules/ai/monthUse';
import { ProviderError, type ChatRequest } from '../modules/ai/providers/openaiCompatible';
import { currentPeriod } from '../modules/ai/settings';
import { TEST_NUMBER, testRecording } from '../modules/ai/testMedia';
import { personCap } from '../modules/ai/wallet';
import { wavSeconds } from '../modules/ai/voice';

class Rollback extends Error {}
async function rolledBack(fn: () => Promise<void>) {
  try {
    await withPlatform(async () => { await fn(); throw new Rollback(); }, { kind: 'platform' }, { timeoutMs: 120_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}
afterAll(() => prisma.$disconnect());

describe('Limits and typical prices', () => {
  it('a person’s own limit wins, then the role’s, then no limit for owner and admins, then the share', () => {
    expect(personLimit({ own: 0, role: 50, manager: true }, 1000, 20)).toBe(0);
    expect(personLimit({ own: null, role: 50, manager: false }, 1000, 20)).toBe(50);
    expect(personLimit({ manager: true }, 1000, 20)).toBeNull();
    expect(personLimit({ manager: false }, 1050, 15)).toBe(157);
  });

  it('prices a typical question and bill at each level, and says when no model does it', () => {
    expect(typicalAt(DEFAULT_ROUTING, 'economy', 'question')).toMatchObject({ model: 'or/gpt-oss-120b', credits: 1 });
    expect(typicalAt(DEFAULT_ROUTING, 'economy', 'bill')).toMatchObject({ model: 'or/gemini-2.5-flash-lite', credits: 2 });
    expect(typicalAt(DEFAULT_ROUTING, 'free', 'question')).toMatchObject({ credits: 1, costInr: 0 });
    // The first model is inactive: its backup answers
    const cfg = structuredClone(DEFAULT_ROUTING);
    cfg.models.find((m) => m.key === 'or/gpt-oss-120b')!.active = false;
    expect(typicalAt(cfg, 'economy', 'question')?.model).toBe('or/deepseek-flash');
    cfg.profiles['extract.document'] = { free: [], economy: [] };
    expect(typicalAt(cfg, 'economy', 'bill')).toBeNull();
    expect(typicalCost(DEFAULT_ROUTING.models.find((m) => m.key === 'or/gemini-3.5-flash-lite')!, 'question', 88).credits).toBe(6);
  });
});

describe('Testing a model', () => {
  const model = (key: string): AiModelDef => DEFAULT_ROUTING.models.find((m) => m.key === key)!;
  const usage = { tokensIn: 100, tokensOut: 10, costUsd: 0.00001 };
  /** A provider that answers each kind of question properly */
  const good = async (req: ChatRequest) => {
    const content = JSON.stringify(req.messages.at(-1)!.content);
    if (req.tools) return { text: '', usage, toolCalls: [{ id: '1', type: 'function' as const, function: { name: 'stock_of', arguments: '{"item":"Blue Pen"}' } }] };
    return { text: content.includes('image_url') ? TEST_NUMBER : content.includes('input_audio') ? 'tone' : '12', usage, toolCalls: [] };
  };
  const vectors = (n: number) => async (texts: string[]) => ({ vectors: texts.map(() => new Array(n).fill(0.1)), usage });
  afterEach(() => setTestApi(null));

  it('tries everything the model is for and adds up the cost', async () => {
    setTestApi(() => ({ chat: good, embed: vectors(1024) }));
    const out = await testModel(model('or/gemini-2.5-flash-lite'));
    expect(out.checks.map((c) => c.key)).toEqual(['answer', 'lookup', 'picture', 'recording']);
    expect(out).toMatchObject({ ok: true, costUsd: 0.00004, message: 'Answers correctly, looks up business data, reads a picture, takes a recording.' });
    expect((await testModel(model('or/gpt-oss-120b'))).checks.map((c) => c.key)).toEqual(['answer', 'lookup']);
    expect((await testModel(model('or/bge-m3'))).message).toBe('Makes search vectors (1024 numbers each).');
  });

  it('fails a model that answers wrongly, never looks anything up, or makes vectors of another size', async () => {
    setTestApi(() => ({ chat: async () => ({ text: 'I think 13', usage, toolCalls: [] }), embed: vectors(768) }));
    const out = await testModel(model('or/gpt-oss-120b'));
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/said “I think 13”.*can’t use it\.$/);
    expect((await testModel(model('or/bge-m3'))).message).toMatch(/768 numbers, not 1024/);
  });

  it('says a provider failure in plain words, once', async () => {
    const fail = (message: string, status?: number) => setTestApi(() => ({ chat: async () => { throw new ProviderError(message, status); }, embed: vectors(1) }));
    fail('openrouter answered 402: {"error":{"message":"Insufficient credits","user_id":"user_x"}}', 402);
    expect((await testModel(model('or/gpt-oss-120b'))).message).toBe('openrouter’s balance is too low for this. Top it up, then test again.');
    fail('openrouter answered 404: No endpoints found', 404);
    expect((await testModel(model('or/gpt-oss-120b'))).message).toMatch(/doesn’t have openai\/gpt-oss-120b/);
    fail('openrouter answered 429: {"error":{"message":"Provider returned error"}}', 429);
    expect((await testModel(model('or/gpt-oss-120b'))).message).toMatch(/busy or over its limit/);
    fail('openrouter answered 500: {"error":{"message":"Oops"},"user_id":"user_x"}', 500);
    expect((await testModel(model('or/gpt-oss-120b'))).message).toBe('Oops.');
  });

  it('says which part failed when the rest works', async () => {
    setTestApi(() => ({ chat: async (req) => { if (JSON.stringify(req.messages).includes('input_audio')) throw new ProviderError('openrouter answered 402', 402); return good(req); }, embed: vectors(1) }));
    const out = await testModel(model('or/gemini-2.5-flash-lite'));
    expect(out.checks.filter((c) => c.ok).map((c) => c.key)).toEqual(['answer', 'lookup', 'picture']);
    expect(out.message).toBe('Taking a recording: openrouter’s balance is too low for this. Top it up, then test again.');
  });

  it('never sends a key to a provider the signed config does not have', async () => {
    let called = false;
    setTestApi(() => { called = true; return { chat: good, embed: vectors(1) }; });
    await expect(testModel({ ...model('or/gpt-oss-120b'), provider: 'elsewhere' })).rejects.toThrow(/doesn’t know the provider/);
    expect(called).toBe(false);
  });

  it('the test recording is a readable half second', () => {
    expect(wavSeconds(Buffer.from(testRecording(), 'base64'))).toBe(0.5);
  });
});

describe('This month’s use', () => {
  it('lists every active person with their use, and adds up features, people who left and automations', async () => {
    await rolledBack(async () => {
      const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
      const user = (name: string, i: number) => db().user.create({ data: { name, email: `mu${i}-${n}@example.test`, mobile: `+91${6 + i}${n}` } });
      const [owner, staff, gone] = [await user('Owner', 0), await user('Staff', 1), await user('Gone', 2)];
      const tenant = await db().tenant.create({ data: { name: `Use ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09' } });
      const role = async (key: string) => (await db().role.findFirstOrThrow({ where: { key, tenantId: null } })).id;
      const [ownerRole, staffRole] = [await role('owner'), await role('staff')];
      for (const [u, r, status] of [[owner, ownerRole, 'active'], [staff, staffRole, 'active'], [gone, staffRole, 'deactivated']] as const) {
        await db().tenantMember.create({ data: { tenantId: tenant.id, userId: u.id, roleId: r, status } });
      }
      const period = new Date(`${currentPeriod(null)}T00:00:00Z`);
      const old = new Date(period.getTime() - 40 * 86_400_000);
      const call = (userId: string | null, feature: string, credits: number, o: { status?: string; reserved?: number; at?: Date } = {}) =>
        db().aiRequest.create({ data: { tenantId: tenant.id, userId, feature, profile: 'chat.fast', quality: 'economy', promptVersion: 't@1', traceId: crypto.randomUUID(), status: o.status ?? 'ok', credits, creditsReserved: o.reserved ?? credits, periodStart: o.at ?? period } });
      await call(staff.id, 'assistant', 7);
      await call(staff.id, 'assistant', 0, { status: 'running', reserved: 3 });
      await call(staff.id, 'capture', 2);
      await call(gone.id, 'capture', 4);
      await call(null, 'insights', 1);
      await call(owner.id, 'search', 0);
      await call(owner.id, 'drafting', 0, { status: 'failed', reserved: 5 });
      await call(owner.id, 'assistant', 99, { at: old });

      const out = await monthUse({ tenantId: tenant.id, userId: owner.id, roleId: ownerRole } as TenantCtx);
      expect(out.people.map((p) => [p.name, p.used, p.manager])).toEqual([['Staff', 12, false], ['Owner', 0, true]]);
      expect(out).toMatchObject({ automations: 1, left: 4 });
      // A failed call counts for nothing; smart search shows, without credits
      expect(out.features).toEqual([
        { feature: 'assistant', credits: 10, times: 2 },
        { feature: 'capture', credits: 6, times: 2 },
        { feature: 'insights', credits: 1, times: 1 },
        { feature: 'search', credits: 0, times: 1 },
      ]);

      // The wallet enforces the same limits the screen shows
      await db().aiQuotaRule.create({ data: { tenantId: tenant.id, roleId: staffRole, perPerson: true, monthlyCap: 40 } });
      expect((await personCap(tenant.id, staff.id, staffRole, 1000, 20)).person).toBe(40);
      await db().aiQuotaRule.create({ data: { tenantId: tenant.id, userId: staff.id, monthlyCap: 15 } });
      expect((await personCap(tenant.id, staff.id, staffRole, 1000, 20)).person).toBe(15);
      expect((await personCap(tenant.id, owner.id, ownerRole, 1000, 20)).person).toBe(1000);
    });
  });
});
