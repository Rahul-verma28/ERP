// Removes named imports that eslint reports as unused. Handles multi-line import braces. Run from frontend/.
import fs from 'node:fs'
import { execSync } from 'node:child_process'
const raw = execSync('npx eslint app components -f json', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const results = JSON.parse(raw.slice(raw.indexOf('[')))
let removed = 0
for (const r of results) {
  const unused = r.messages.filter((m) => m.ruleId === '@typescript-eslint/no-unused-vars' && /is defined but never used/.test(m.message))
  if (!unused.length) continue
  let text = fs.readFileSync(r.filePath, 'utf8')
  const lines = text.split('\n')
  for (const m of unused) {
    const name = m.message.match(/^'([^']+)'/)[1]
    // find the import statement covering the reported line
    let s = m.line - 1
    while (s >= 0 && !/^import\b/.test(lines[s])) s--
    if (s < 0 || !/^import\b/.test(lines[s])) continue
    let e = s
    while (e < lines.length && !/from\s+['"]/.test(lines[e]) && !/^import\s+['"]/.test(lines[e])) e++
    const block = lines.slice(s, e + 1).join('\n')
    const open = block.indexOf('{'), close = block.indexOf('}')
    if (open < 0 || close < 0) continue
    const specs = block.slice(open + 1, close).split(',').map((x) => x.trim()).filter(Boolean)
    const kept = specs.filter((sp) => { const local = sp.replace(/^type\s+/, '').split(/\s+as\s+/).pop(); return local !== name })
    if (kept.length === specs.length) continue
    removed++
    const head = block.slice(0, open).trimEnd()
    const tail = block.slice(close + 1)
    const rebuilt = kept.length
      ? `${head} { ${kept.join(', ')} }${tail}`
      : tail.trim().startsWith('from') ? '' : `${head}${tail}`
    lines.splice(s, e - s + 1, ...(rebuilt === '' ? [] : rebuilt.split('\n')))
    text = lines.join('\n')
  }
  fs.writeFileSync(r.filePath, lines.join('\n'), 'utf8')
}
console.log('removed specifiers:', removed)
