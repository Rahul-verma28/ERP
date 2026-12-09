// Moves arbitrary type sizes, z-index, radius and 4px-grid spacing in ERP pages onto the scale.
// Usage (repo root): node docs/ui-overhaul/tools/tokenize-scale.mjs [--write]
// Same file scope as tokenize-colors.mjs. Values outside the mapping are reported and left alone.
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const FE = path.join(ROOT, 'frontend')
const WRITE = process.argv.includes('--write')
const SEP = '[\\\\/]' // matches both Windows and POSIX separators
const EXCLUDE = [new RegExp(`${SEP}components${SEP}marketing${SEP}`), new RegExp(`${SEP}app${SEP}page\\.tsx$`),
  new RegExp(`${SEP}app${SEP}print${SEP}`), new RegExp(`${SEP}app${SEP}\(legal\)${SEP}`),
  /sales-doc-view\.tsx$/, /thermal-receipt\.tsx$/, /doc-preview\.tsx$/]

// Type ramp: 12 / 14 / 16 / 18 / 20 / 24 / 30 px
const TEXT = (px) => (px <= 12 ? 'xs' : px <= 14 ? 'sm' : px <= 16 ? 'base' : px <= 18 ? 'lg' : px <= 20 ? 'xl' : px <= 24 ? '2xl' : px <= 30 ? '3xl' : null)
// Radius scale: 2 / 4 / 6 / 8 / 12 / 16 / 24 px
const RADIUS = (px) => (px <= 2 ? 'xs' : px <= 4 ? 'sm' : px <= 6 ? 'md' : px <= 8 ? 'lg' : px <= 12 ? 'xl' : px <= 16 ? '2xl' : px <= 24 ? '3xl' : null)
// Spacing: 4px grid, Tailwind unit = 4px. Off-grid values round to the nearest multiple of 4 (ties go up).
const SPACE_UNITS = (px) => { const r = Math.floor(px / 4 + 0.5); return r }
const ZINDEX = { 1: 'raised', 60: 'popover', 100: 'tooltip' }

const stats = { text: 0, radius: 0, space: 0, zindex: 0, leftText: new Map(), leftRadius: new Map(), leftSpace: new Map() }
function convert(src) {
  let out = src.replace(/(?<![\w-])((?:[\w-]+:)*)text-\[(\d+(?:\.\d+)?)px\]/g, (m, v, px) => {
    const k = TEXT(parseFloat(px))
    if (!k) { stats.leftText.set(px, (stats.leftText.get(px) || 0) + 1); return m }
    stats.text++; return `${v}text-${k}`
  })
  out = out.replace(/(?<![\w-])((?:[\w-]+:)*)rounded-\[(\d+(?:\.\d+)?)px\]/g, (m, v, px) => {
    const k = RADIUS(parseFloat(px))
    if (!k) { stats.leftRadius.set(px, (stats.leftRadius.get(px) || 0) + 1); return m }
    stats.radius++; return `${v}rounded-${k}`
  })
  out = out.replace(/(?<![\w-])((?:[\w-]+:)*)(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\[(\d+(?:\.\d+)?)px\]/g, (m, v, prop, px) => {
    const n = SPACE_UNITS(parseFloat(px))
    if (n > 16) { stats.leftSpace.set(px, (stats.leftSpace.get(px) || 0) + 1); return m }
    stats.space++
    const sign = prop.startsWith('-') ? '-' : ''
    return `${v}${prop}-${n}`
  })
  out = out.replace(/(?<![\w-])((?:[\w-]+:)*)z-\[(\d+)\]/g, (m, v, n) => {
    const k = ZINDEX[n]
    if (!k) return m
    stats.zindex++; return `${v}z-${k}`
  })
  return out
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
let changedFiles = 0
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const out = convert(src)
  if (out !== src) { changedFiles++; if (WRITE) fs.writeFileSync(f, out, 'utf8') }
}
console.log(JSON.stringify({ changedFiles, text: stats.text, radius: stats.radius, space: stats.space, zindex: stats.zindex,
  leftText: Object.fromEntries(stats.leftText), leftRadius: Object.fromEntries(stats.leftRadius), leftSpace: Object.fromEntries(stats.leftSpace) }, null, 1))
