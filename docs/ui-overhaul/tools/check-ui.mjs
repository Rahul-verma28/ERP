// Guard for the ERP UI rules (docs/ui-overhaul/04-patterns.md). Counts violations in ERP pages and components
// and fails when a count goes above the recorded baseline, so new work cannot add raw values.
//   node docs/ui-overhaul/tools/check-ui.mjs            check against ui-baseline.json (exit 1 on increase)
//   node docs/ui-overhaul/tools/check-ui.mjs --update   record the current counts as the baseline
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const FE = path.join(ROOT, 'frontend')
const BASE = path.join(import.meta.dirname, 'ui-baseline.json')
const SEP = '[\\\\/]' // matches both Windows and POSIX separators
// Out of the ERP sweep: public site, print/document output, legal pages, brand marks and fixed document colours.
const EXCLUDE = [new RegExp(`${SEP}components${SEP}marketing${SEP}`), new RegExp(`${SEP}app${SEP}page\\.tsx$`),
  new RegExp(`${SEP}app${SEP}print${SEP}`), new RegExp(`${SEP}app${SEP}\\(legal\\)${SEP}`),
  /apple-icon\.tsx$/, /opengraph-image\.tsx$/, /app[\/]layout\.tsx$/, /sales-doc-view\.tsx$/, /thermal-receipt\.tsx$/, /doc-preview\.tsx$/,
  /oauth-buttons\.tsx$/, /logo-upload\.tsx$/]

const RULES = {
  rawPaletteColour: /(?<![\w-])(?:dark:)?(?:bg|text|border|ring|from|to|via|fill|stroke|outline|shadow|divide|placeholder)-(?:red|green|emerald|amber|yellow|blue|sky|indigo|violet|purple|rose|slate|gray|zinc|orange|teal|cyan|pink|lime|stone|neutral)-\d{2,3}/g,
  hexInCode: /#[0-9a-fA-F]{6}\b/g,
  arbitraryTextSize: /text-\[\d+(?:\.\d+)?px\]/g,
  arbitraryRadius: /rounded-\[\d+(?:\.\d+)?px\]/g,
  arbitraryZIndex: /z-\[\d+\]/g,
  inlineStyle: /style=\{\{/g,
}

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else if (/\.tsx$/.test(e.name) && !EXCLUDE.some((r) => r.test(p))) acc.push(p)
  }
  return acc
}

const counts = Object.fromEntries(Object.keys(RULES).map((k) => [k, 0]))
const rawTablePages = []
const perFile = {}
for (const f of [...walk(path.join(FE, 'app')), ...walk(path.join(FE, 'components'))]) {
  const src = fs.readFileSync(f, 'utf8')
  for (const [k, re] of Object.entries(RULES)) {
    const n = (src.match(re) || []).length
    counts[k] += n
    if (n) (perFile[k] ??= []).push([n, path.relative(FE, f)])
  }
  if (/<table\b/.test(src)) rawTablePages.push(path.relative(FE, f).split(path.sep).join('/'))
}
counts.rawTableFiles = rawTablePages.length
const current = { ...counts }
if (process.argv.includes('--files')) for (const [k, rows] of Object.entries(perFile)) console.log(k, rows.sort((a, b) => b[0] - a[0]).slice(0, 8))

if (process.argv.includes('--update')) {
  fs.writeFileSync(BASE, JSON.stringify(current, null, 1) + '\n')
  console.log('baseline written:', current)
  process.exit(0)
}
const base = fs.existsSync(BASE) ? JSON.parse(fs.readFileSync(BASE, 'utf8')) : null
if (!base) { console.log('no baseline yet; current counts:', current); process.exit(0) }
let worse = false
for (const k of Object.keys(current)) {
  const was = base[k] ?? 0, now = current[k]
  const mark = now > was ? 'UP' : now < was ? 'down' : 'same'
  if (now > was) worse = true
  console.log(`${k.padEnd(20)} ${String(was).padStart(5)} -> ${String(now).padStart(5)}  ${mark}`)
}
if (worse) { console.log('\nNew raw values were added. Use tokens and shared components (see 04-patterns.md).'); process.exit(1) }
console.log('\nno increase against baseline')
