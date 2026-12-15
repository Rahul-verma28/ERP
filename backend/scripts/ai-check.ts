import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

// The AI boundary check (see src/modules/ai/contract.ts): npm run ai:check
//   1. The AI engine (src/modules/ai) uses only its own tables (ai_*, usage_*) and core ones.
//   2. It imports business modules only through their ai.ts.
//   3. A business module's ai.ts imports from the engine only the contract.
// A test runs it too, so `npm test` fails when the boundary is crossed.

/** Prisma models the engine may use besides its own ai* models */
const CORE_MODELS = new Set(['usageWallet', 'usageLedger', 'tenant', 'user', 'tenantMember', 'role', 'storedFile']);
/** Tables the engine's SQL may name besides ai_* and usage_* */
const CORE_TABLES = new Set(['tenants', 'users', 'tenant_members', 'roles', 'stored_files']);
/** Modules the engine may import directly: platform pieces, not business data */
const CORE_MODULES = new Set(['access', 'audit', 'licensing', 'notifications', 'files', 'tenancy', 'identity', 'system', 'account']);

export interface Violation {
  file: string;
  line: number;
  rule: string;
  text: string;
}

const tsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));

const code = (line: string) => !/^\s*(\/\/|\*|\/\*)/.test(line);

export function checkAiBoundary(root = join(__dirname, '..')): Violation[] {
  const src = join(root, 'src', 'modules');
  const out: Violation[] = [];
  const add = (file: string, line: number, rule: string, text: string) => out.push({ file: relative(root, file).replace(/\\/g, '/'), line, rule, text: text.trim().slice(0, 160) });

  for (const file of tsFiles(join(src, 'ai'))) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (!code(line)) return;
      for (const m of line.matchAll(/\b(?:db\(\)|prisma|client|tx)\.([a-zA-Z]\w*)\b/g)) {
        const model = m[1];
        if (!/^ai[A-Z]/.test(model) && !CORE_MODELS.has(model)) add(file, i + 1, `uses the business model "${model}": ask its module's ai.ts`, line);
      }
      for (const m of line.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+)\b(?!\s*\()/g)) {
        const table = m[1];
        if (!/^(ai|usage)_/.test(table) && !CORE_TABLES.has(table)) add(file, i + 1, `SQL names the business table "${table}": ask its module's ai.ts`, line);
      }
      const imp = /from '\.\.\/([a-z]+)\/([\w/]+)'/.exec(line);
      if (imp && !CORE_MODULES.has(imp[1]) && imp[2] !== 'ai') add(file, i + 1, `imports ${imp[1]}/${imp[2]}: business modules are reached only through their ai.ts`, line);
    });
  }

  for (const mod of readdirSync(src)) {
    const file = join(src, mod, 'ai.ts');
    if (mod === 'ai' || !existsSync(file)) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      const imp = /from '\.\.\/ai\/([\w/]+)'/.exec(line);
      if (code(line) && imp && imp[1] !== 'contract') add(file, i + 1, 'a module’s ai.ts may import only ai/contract from the AI engine', line);
    });
  }
  return out;
}

if (require.main === module) {
  const v = checkAiBoundary();
  for (const x of v) console.log(`${x.file}:${x.line}  ${x.rule}\n    ${x.text}`);
  console.log(v.length ? `\n${v.length} AI boundary problem${v.length === 1 ? '' : 's'}.` : 'AI boundary OK: the engine reaches business data only through each module’s ai.ts.');
  process.exit(v.length ? 1 : 0);
}
