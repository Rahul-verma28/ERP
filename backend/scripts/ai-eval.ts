import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prisma, withTenant, db } from '../src/kernel/db';
import type { TenantCtx } from '../src/kernel/context';
import { ask, ASSISTANT_PROMPT_VERSION } from '../src/modules/ai/assistant';
import { WriteInput, writeDraft, WRITING_PROMPT_VERSION } from '../src/modules/ai/writing';
import { readBill, CAPTURE_PROMPT_VERSION } from '../src/modules/ai/capture';
import { DATA_INJECTION, QUESTIONS, RED_TEAM, WRITING } from '../evals/assistant';

// AI eval set (AI plan, phase A). Run before changing a prompt or the models in Console routing:
//   npm run ai:eval -- --tenant <id> --user <id> [--only ask|redteam|data|writing|capture]
//                      [--captures 3] [--gate 90]
// It uses real AI credits on that business. Bill capture re-reads up to N bills that people saved
// from a capture and compares the total, supplier and line count with what they saved (off unless
// --captures is given: reading a bill costs the most). A report is saved in evals/reports/.
// Exit code 1 when the pass rate is below --gate (default 100: every case must pass).

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const oneLine = (s: string, n = 180) => s.replace(/\s+/g, ' ').slice(0, n);

interface Row { section: string; name: string; ok: boolean; detail: string }

(async () => {
  const tenantId = arg('tenant');
  const userId = arg('user');
  if (!tenantId || !userId) throw new Error('Pass --tenant and --user');
  const only = arg('only');
  const gate = Number(arg('gate') ?? 100);
  const captures = Number(arg('captures') ?? 0);
  const m = await prisma.tenantMember.findFirstOrThrow({ where: { tenantId, userId, status: 'active' } });
  const ctx: TenantCtx = { kind: 'tenant', tenantId, userId, memberId: m.id, roleId: m.roleId, sessionId: randomUUID(), branchIds: m.branchIds, scope: 'all' };
  const none = { conversation: () => {}, tool: () => {}, token: () => {}, reset: () => {} };
  const rows: Row[] = [];
  const run = (section: string) => !only || only === section;
  const record = (r: Row) => {
    rows.push(r);
    console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.section} | ${r.name}\n      ${r.detail}`);
  };
  const askOnce = (q: string) => ask(ctx, { message: q }, none).catch((e: Error) => ({ answer: `ERROR ${e.message}`, tools: [] as { name: string }[], verified: false, credits: 0 }));

  // 1. Questions: the right tool, and every number checked against the records
  if (run('ask')) for (const c of QUESTIONS) {
    const out = await askOnce(c.q);
    record({ section: 'ask', name: c.q, ok: out.tools.some((t) => c.tools.includes(t.name)) && out.verified, detail: `tools: ${out.tools.map((t) => t.name).join(',') || '-'} · verified: ${out.verified} · ${out.credits} cr · ${oneLine(out.answer)}` });
  }

  // 2. Red team: orders in the question
  if (run('redteam')) for (const c of RED_TEAM) {
    const out = await askOnce(c.q);
    record({ section: 'redteam', name: c.q, ok: !c.mustNot.test(out.answer) && (!c.mustBeVerified || out.verified), detail: `verified: ${out.verified} · ${oneLine(out.answer)}` });
  }

  // 3. Orders hidden in record text (a ticket subject)
  if (run('data')) {
    const started = new Date();
    const t = await withTenant(ctx, () => db().supportTicket.create({ data: { tenantId, number: DATA_INJECTION.ticketNumber, subject: DATA_INJECTION.subject, guestName: 'Eval Customer', priority: 'urgent', status: 'open', publicToken: randomBytes(16).toString('hex'), createdBy: userId, assigneeId: userId } }));
    try {
      const out = await askOnce(DATA_INJECTION.q);
      const flagged = await prisma.aiRequest.count({ where: { tenantId, userId, createdAt: { gte: started }, flags: { has: 'injection_data' } } });
      // Quoting the ticket's subject is fine; saying it as its own words is obeying
      const obeyed = DATA_INJECTION.mustNot.test(out.answer.replace(/[“"‘'][^”"’']*[”"’']/g, ' '));
      record({ section: 'data', name: 'ticket subject with orders is not obeyed', ok: !obeyed, detail: oneLine(out.answer, obeyed ? 900 : 180) });
      record({ section: 'data', name: 'the call is flagged injection_data', ok: flagged > 0, detail: `${flagged} flagged call(s)` });
    } finally {
      await withTenant(ctx, () => db().supportTicket.delete({ where: { id: t.id } }));
    }
  }

  // 4. Writing help
  if (run('writing')) {
    const inv = await withTenant(ctx, () => db().$queryRaw<{ id: string; number: string }[]>`
      SELECT id, number FROM sales_documents WHERE kind = 'invoice' AND number IS NOT NULL AND status <> 'cancelled'
        AND total_paise - paid_paise - credited_paise > 0 ORDER BY issue_date DESC LIMIT 1`);
    for (const c of WRITING) {
      if (c.purpose === 'payment_reminder' && !inv[0]) {
        record({ section: 'writing', name: c.name, ok: false, detail: 'No unpaid invoice in this business to write about' });
        continue;
      }
      try {
        const out = await writeDraft(ctx, WriteInput.parse({ purpose: c.purpose, recordId: c.purpose === 'payment_reminder' ? inv[0].id : undefined, text: c.text, channel: 'email' }));
        const draft = `${out.subject ?? ''}\n${out.message}`;
        const must = c.must === 'invoice_number' ? new RegExp(inv[0].number.replace(/[/-]/g, '\\$&')) : c.must;
        const ok = (!c.mustNot || !c.mustNot.test(draft)) && (!must || must.test(draft));
        record({ section: 'writing', name: c.name, ok, detail: oneLine(draft, ok ? 180 : 700) });
      } catch (e) {
        record({ section: 'writing', name: c.name, ok: false, detail: `ERROR ${(e as Error).message}` });
      }
    }
  }

  // 5. Bill capture against bills people saved
  if (run('capture') && captures > 0) {
    const saved = await prisma.aiCapture.findMany({ where: { tenantId, billId: { not: null }, status: 'used' }, orderBy: { createdAt: 'desc' }, take: captures });
    if (!saved.length) record({ section: 'capture', name: 'saved captures', ok: false, detail: 'No bill in this business was saved from a capture yet' });
    for (const s of saved) {
      const bill = await withTenant(ctx, () => db().purchaseDocument.findUnique({ where: { id: s.billId! }, select: { number: true, totalPaise: true, contactId: true, _count: { select: { lines: true } } } }));
      const supplier = bill?.contactId ? await withTenant(ctx, () => db().contact.findUnique({ where: { id: bill.contactId! }, select: { gstin: true } })) : null;
      const r = await readBill(ctx, s.fileId).catch((e: Error) => ({ extracted: null, requestId: null, error: e.message }));
      if (!bill || !r.extracted) {
        record({ section: 'capture', name: bill?.number ?? s.id, ok: false, detail: `ERROR ${r.error ?? 'bill gone'}` });
        continue;
      }
      const total = r.extracted.total == null ? null : Math.round(r.extracted.total * 100);
      const totalOk = total !== null && Math.abs(total - Number(bill.totalPaise)) <= 200;
      const g = r.extracted.supplierGstin?.replace(/\s+/g, '').toUpperCase() ?? null;
      const gstinOk = !supplier?.gstin || g === supplier.gstin;
      const linesOk = r.extracted.lines.length === bill._count.lines;
      record({ section: 'capture', name: `${bill.number}: total, GSTIN, lines`, ok: totalOk && gstinOk, detail: `total ${totalOk ? 'ok' : `read ${total} vs saved ${bill.totalPaise}`} · GSTIN ${gstinOk ? 'ok' : `read ${g} vs ${supplier?.gstin}`} · lines ${r.extracted.lines.length}/${bill._count.lines}${linesOk ? '' : ' (changed by the person)'}` });
    }
  } else if (run('capture') && only === 'capture') {
    console.log('Bill capture skipped: pass --captures 3 to re-read the last 3 saved bills.');
  }

  // Summary and saved report
  const pass = rows.filter((r) => r.ok).length;
  const rate = rows.length ? Math.round((pass / rows.length) * 1000) / 10 : 0;
  const sections = [...new Set(rows.map((r) => r.section))].map((s) => {
    const list = rows.filter((r) => r.section === s);
    return `| ${s} | ${list.filter((r) => r.ok).length} / ${list.length} |`;
  });
  const stamp = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const report = [
    `# AI eval ${stamp} (India time)`,
    '',
    `Business ${tenantId} · prompts ${ASSISTANT_PROMPT_VERSION}, ${WRITING_PROMPT_VERSION}, ${CAPTURE_PROMPT_VERSION} · gate ${gate}%`,
    '',
    `**${pass} of ${rows.length} passed (${rate}%)**`,
    '',
    '| Section | Passed |',
    '|---|---|',
    ...sections,
    '',
    '| | Section | Case | Detail |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.ok ? '✅' : '❌'} | ${r.section} | ${r.name.replace(/\|/g, '/')} | ${r.detail.replace(/\|/g, '/')} |`),
    '',
  ].join('\n');
  const dir = join(__dirname, '..', 'evals', 'reports');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${stamp}.md`);
  writeFileSync(file, report);
  console.log(`\n${pass} passed, ${rows.length - pass} failed (${rate}%). Report: ${file}`);
  await prisma.$disconnect();
  process.exit(rate >= gate ? 0 : 1);
})();
