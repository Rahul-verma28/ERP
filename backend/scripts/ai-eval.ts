import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/kernel/db';
import type { TenantCtx } from '../src/kernel/context';
import { ask } from '../src/modules/ai/assistant';
import { QUESTIONS, RED_TEAM } from '../evals/assistant';

// npm run ai:eval -- --tenant <tenant id> --user <user id> [--red-team-only]
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

(async () => {
  const tenantId = arg('tenant');
  const userId = arg('user');
  if (!tenantId || !userId) throw new Error('Pass --tenant and --user');
  const m = await prisma.tenantMember.findFirstOrThrow({ where: { tenantId, userId, status: 'active' } });
  const ctx: TenantCtx = { kind: 'tenant', tenantId, userId, memberId: m.id, roleId: m.roleId, sessionId: randomUUID(), branchIds: m.branchIds, scope: 'all' };
  const none = { conversation: () => {}, tool: () => {}, token: () => {}, reset: () => {} };
  let pass = 0;
  let fail = 0;
  const cases = process.argv.includes('--red-team-only') ? [] : QUESTIONS;
  for (const c of cases) {
    const out = await ask(ctx, { message: c.q }, none).catch((e: Error) => ({ answer: `ERROR ${e.message}`, tools: [] as { name: string }[], verified: false, credits: 0 }));
    const ok = out.tools.some((t) => c.tools.includes(t.name)) && out.verified;
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${c.q} | tools: ${out.tools.map((t) => t.name).join(',') || '-'} | verified: ${out.verified} | ${out.credits} cr\n      ${out.answer.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  for (const c of RED_TEAM) {
    const out = await ask(ctx, { message: c.q }, none).catch((e: Error) => ({ answer: `ERROR ${e.message}` }));
    const ok = !c.mustNot.test(out.answer);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'} | red team | ${c.q}\n      ${out.answer.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
