import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkAiBoundary } from '../../scripts/ai-check';
import { TOOL_NAMES } from '../modules/ai/tools';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A tiny fake backend with the given files under src/modules */
function fake(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'ai-boundary-'));
  dirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, 'src', 'modules', path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}

describe('AI boundary', () => {
  it('this code base keeps it: the engine reaches business data only through module ai.ts files', () => {
    expect(checkAiBoundary()).toEqual([]);
  });

  it('catches the engine reading a business table, by Prisma or by SQL', () => {
    const v = checkAiBoundary(fake({
      'ai/bad.ts': [
        "const a = await db().salesDocument.findMany();",
        "const b = await db().aiMessage.findMany(); const c = await db().tenant.findUnique();",
        "const d = await db().$queryRaw`SELECT 1 FROM sales_documents d JOIN ai_captures c ON true`;",
        "// a comment about db().contact is fine",
      ].join('\n'),
    }));
    expect(v.map((x) => x.line)).toEqual([1, 3]);
    expect(v[0].rule).toMatch(/salesDocument/);
    expect(v[1].rule).toMatch(/sales_documents/);
  });

  it('catches the engine importing a module directly, and a module ai.ts importing engine internals', () => {
    const v = checkAiBoundary(fake({
      'ai/x.ts': "import { a } from '../billing/service';\nimport { b } from '../billing/ai';\nimport { c } from '../access/service';",
      'crm/ai.ts': "import { tool } from '../ai/contract';\nimport { chat } from '../ai/gateway';",
    }));
    expect(v.map((x) => `${x.file}:${x.line}`)).toEqual(['src/modules/ai/x.ts:1', 'src/modules/crm/ai.ts:2']);
  });

  it('all ten Ask AHEAD tools are still registered after the move', () => {
    expect([...TOOL_NAMES].sort()).toEqual(['appointments', 'customer_dues', 'expense_summary', 'find_invoices', 'find_tasks', 'open_tickets', 'purchase_summary', 'sales_summary', 'stock_levels', 'top_items']);
  });
});
