// Replaces class-level hex values (bg-[#…], text-[#…], border-[#…]) that have a token equivalent. Run from frontend/.
import fs from 'node:fs'
import path from 'node:path'
const MAP = { '1F7A4D': 'success', '8A5A00': 'warning', 'B42318': 'danger', 'FDECEA': 'danger-subtle',
  'FFF8EB': 'warning-subtle', 'FFF3D6': 'warning-subtle', 'E6F4EC': 'success-subtle', '141A3A': 'brand-panel' }
const SKIP = /marketing|[\/]print[\/]|\(legal\)|sales-doc-view|thermal-receipt|doc-preview|app[\/]page\.tsx|oauth-buttons|logo-upload/
function walk(d, a = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p, a); else if (/\.tsx$/.test(e.name) && !SKIP.test(p)) a.push(p)
  }
  return a
}
let total = 0
for (const f of [...walk('app'), ...walk('components')]) {
  const src = fs.readFileSync(f, 'utf8')
  const out = src.replace(/\b(bg|text|border)-\[#([0-9A-Fa-f]{6})\]/g, (m, pre, hx) => {
    const t = MAP[hx.toUpperCase()]
    if (!t) return m
    total++
    return `${pre}-${t}`
  })
  if (out !== src) fs.writeFileSync(f, out, 'utf8')
}
console.log('replaced', total)
