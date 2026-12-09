// Moves raw Tailwind palette colours in ERP pages to semantic tokens.
// Usage (repo root): node docs/ui-overhaul/tools/tokenize-colors.mjs [--write]
// Without --write it only prints counts. Dark-mode neutral overrides are left alone (reviewed by hand).
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const FE = path.join(ROOT, 'frontend')
const WRITE = process.argv.includes('--write')

const ROLE = {
  emerald: 'success', green: 'success', lime: 'success',
  amber: 'warning', yellow: 'warning', orange: 'warning',
  red: 'danger', rose: 'danger',
  blue: 'info', sky: 'info', cyan: 'info', teal: 'info',
  indigo: 'highlight', violet: 'highlight', purple: 'highlight', pink: 'highlight',
}
const NEUTRAL = new Set(['neutral', 'slate', 'gray', 'zinc', 'stone'])
const SUBTLE = new Set(['50', '100', '200', '900', '950'])

const SEP = '[\\\\/]' // matches both Windows and POSIX separators
const EXCLUDE = [new RegExp(`${SEP}components${SEP}marketing${SEP}`), new RegExp(`${SEP}app${SEP}page\\.tsx$`),
  new RegExp(`${SEP}app${SEP}print${SEP}`), new RegExp(`${SEP}app${SEP}\\(legal\\)${SEP}`),
  /sales-doc-view\.tsx$/, /thermal-receipt\.tsx$/, /doc-preview\.tsx$/]

function roleClass(prefix, role, shade) {
  if (prefix === 'text') return `text-${role}`
  if (prefix === 'ring') return `ring-${role}-solid`
  if (prefix === 'border' || prefix === 'divide' || prefix === 'outline') return `${prefix}-${role}-border`
  if (prefix === 'placeholder') return `placeholder-${role}`
  // bg, from, to, via, fill, stroke, shadow, decoration, accent, caret
  const kind = SUBTLE.has(shade) ? 'subtle' : 'solid'
  return `${prefix}-${role}-${kind}`
}
function neutralClass(prefix, shade) {
  if (prefix === 'text') return ['700', '800', '900'].includes(shade) ? 'text-foreground' : 'text-muted-foreground'
  if (prefix === 'bg' || prefix === 'from' || prefix === 'to' || prefix === 'via') {
    if (['50', '100', '200'].includes(shade)) return `${prefix}-muted`
    if (['700', '800', '900', '950'].includes(shade)) return `${prefix}-foreground`
    return `${prefix}-muted-foreground`
  }
  if (prefix === 'border') return ['300', '400'].includes(shade) ? 'border-input' : 'border-border'
  if (prefix === 'ring') return 'ring-ring'
  if (prefix === 'placeholder') return 'placeholder-muted-foreground'
  return `${prefix}-muted-foreground`
}

const TOKEN = /(?<![\w\-\/.])((?:[\w-]+:)*)(bg|text|border|ring|from|to|via|fill|stroke|outline|shadow|divide|placeholder|decoration|accent|caret)-([a-z]+)-(\d{2,3})((?:\/\d+)?)(?![\w\-.])/g
const WHITE = /(?<![\w\-\/.])((?:[\w-]+:)*)(bg|text)-(white)(?![\w\-.])/g

function dedupe(literal) {
  // drop "dark:X" when the same literal already has X unprefixed
  const parts = literal.split(/(\s+)/)
  const base = new Set(parts.filter((p) => p && !/^\s/.test(p) && !p.startsWith('dark:')))
  return parts.map((p) => (p.startsWith('dark:') && base.has(p.slice(5)) ? '' : p)).join('')
    .replace(/\s{2,}/g, ' ')
}

function convert(text, stats) {
  let changed = 0
  const out = text.replace(TOKEN, (m, variants, prefix, family, shade, opacity) => {
    if (variants.includes('dark:') && NEUTRAL.has(family)) { stats.skippedDarkNeutral++; return m }
    let next = null
    if (ROLE[family]) next = roleClass(prefix, ROLE[family], shade)
    else if (NEUTRAL.has(family)) next = neutralClass(prefix, shade)
    if (!next) return m
    stats.replaced++
    changed++
    return variants + next + opacity
  })
  const out2 = out.replace(WHITE, (m, variants, prefix) => {
    stats.replaced++
    if (prefix === 'bg') return variants + 'bg-card'
    return variants + 'text-primary-foreground'
  })
  // tidy duplicate dark overrides inside each quoted class string
  const out3 = out2.replace(/(["'`])([^"'`\n]*)\1/g, (m, q, body) => {
    if (!/dark:/.test(body)) return m
    return q + dedupe(body) + q
  })
  return out3
}

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else if (/\.tsx$/.test(e.name) && !EXCLUDE.some((r) => r.test(p))) acc.push(p)
  }
  return acc
}

const files = [...walk(path.join(FE, 'app')), ...walk(path.join(FE, 'components'))]
const total = { files: 0, replaced: 0, skippedDarkNeutral: 0 }
const perFile = []
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const stats = { replaced: 0, skippedDarkNeutral: 0 }
  const out = convert(src, stats)
  if (out !== src) {
    total.files++
    total.replaced += stats.replaced
    total.skippedDarkNeutral += stats.skippedDarkNeutral
    perFile.push(`${path.relative(FE, f)}\t${stats.replaced}`)
    if (WRITE) fs.writeFileSync(f, out, 'utf8')
  } else total.skippedDarkNeutral += stats.skippedDarkNeutral
}
console.log(JSON.stringify(total, null, 1))
if (!WRITE) console.log(perFile.slice(0, 15).join('\n'))
