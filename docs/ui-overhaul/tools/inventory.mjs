// Generates docs/ui-overhaul/01-inventory.md and 01-role-page-matrix.csv from the code.
// Run from the repo root: node docs/ui-overhaul/tools/inventory.mjs
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const FE = path.join(ROOT, 'frontend')
const OUT = path.join(ROOT, 'docs/ui-overhaul')
const roles = JSON.parse(fs.readFileSync(path.join(OUT, 'tools/role-matrix.json'), 'utf8'))

const walk = (dir, filter, acc = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, filter, acc)
    else if (filter(p)) acc.push(p)
  }
  return acc
}
const rel = (p) => path.relative(FE, p).split(path.sep).join('/')
const read = (p) => fs.readFileSync(p, 'utf8')

// ---- status from git: a page changed since the sweep began (commit 4819b90) has had the mechanical pass
import { execSync } from 'node:child_process'
let changedSinceStart = new Set()
try {
  changedSinceStart = new Set(execSync('git diff --name-only 4819b90 HEAD -- frontend/app frontend/components', { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(Boolean).map((f) => f.replace(/^frontend\//, '')))
} catch { /* no git: every page stays todo */ }

// ---- routes
const pages = walk(path.join(FE, 'app'), (p) => /[\\/]page\.tsx$/.test(p))
const routeOf = (file) => {
  const dir = rel(path.dirname(file)).replace(/^app\/?/, '')
  const segs = dir.split('/').filter(Boolean).filter((s) => !/^\(.*\)$/.test(s))
  return '/' + segs.map((s) => s.replace(/^\[(.+)\]$/, ':$1')).join('/')
}
const moduleOf = (route) => {
  const m = route.match(/^\/m\/([^/]+)/)
  if (m) return m[1]
  const first = route.split('/')[1] || 'root'
  return first
}
const archetypeOf = (route, src) => {
  if (route === '/' || route === '/app') return 'dashboard'
  if (/^\/(auth|login|signup|forgot-password|verify-email|invite|start)/.test(route)) return 'auth'
  if (/\/print\//.test(route) || /^\/print/.test(route)) return 'document'
  if (/^\/(legal|privacy|terms)/.test(route)) return 'static'
  if (/^\/settings/.test(route) || /settings/.test(route)) return 'settings'
  if (/\/setup$|\/configuration$|\/knowledge$/.test(route)) return 'settings'
  if (/Stepper|<Steps\b/.test(src) && /new|capture|setup|import/.test(route)) return 'wizard'
  if (/:(id|token|kind|slug)\b/.test(route) && /\/edit$/.test(route)) return 'form'
  if (/\/new$|\/edit$/.test(route)) return 'form'
  if (/:(id|token|kind|slug)\b/.test(route)) return 'detail'
  if (/DataList/.test(src)) return 'list'
  if (/<table/.test(src)) return 'list'
  if (/Chart|StatGrid|SummaryCards/.test(src)) return 'dashboard-like'
  return 'other'
}
const pageRows = pages.map((file) => {
  const src = read(file)
  const route = routeOf(file)
  const gates = [...new Set([...src.matchAll(/permission="([^"]+)"/g)].map((m) => m[1]))]
  const usesCan = [...new Set([...src.matchAll(/can\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]))]
  const hex = (src.match(/#[0-9a-fA-F]{6}\b/g) || []).length
  const arb = (src.match(/-\[[^\]\s]+\]/g) || []).length
  return {
    route,
    file: rel(file),
    module: moduleOf(route),
    archetype: archetypeOf(route, src),
    gates,
    canChecks: usesCan.filter((k) => !gates.includes(k)),
    dataList: /DataList/.test(src),
    rawTable: /<table/.test(src),
    pageHeader: /PageHeader/.test(src),
    modals: (src.match(/DialogContent|SidePanel|SheetContent|ConfirmDialog/g) || []).length,
    hex,
    arb,
    status: changedSinceStart.has(rel(file)) ? (/<table/.test(src) ? 'partial: tokens, raw table left' : 'partial: tokens and scale') : (/<table/.test(src) ? 'todo: raw table' : 'todo'),
  }
})

// role access: a page is open to a role when every gate permission is held by it;
// pages without an explicit gate are reachable by any signed-in member (their data is server-checked).
const roleKeys = Object.keys(roles)
const access = (row, role) => row.gates.length === 0 || row.gates.every((g) => roles[role].permissions.includes(g) || roles[role].permissions.includes('*'))

// ---- components
const comps = walk(path.join(FE, 'components'), (p) => p.endsWith('.tsx'))
const appFiles = walk(path.join(FE, 'app'), (p) => p.endsWith('.tsx'))
const allSrc = new Map([...comps, ...appFiles].map((f) => [f, read(f)]))
const compRows = comps.map((file) => {
  const src = allSrc.get(file)
  const exps = [...src.matchAll(/export (?:function|const) ([A-Z]\w*)/g)].map((m) => m[1])
  return exps.map((name) => {
    // References: every whole-word mention in app, components and lib, minus the definition itself.
    // JSX-only counting missed components used through config objects or as functions.
    let refs = 0
    const re = new RegExp(`\\b${name}\\b`, 'g')
    for (const [, s] of allSrc) refs += (s.match(re) || []).length
    const uses = Math.max(0, refs - 1)
    return { name, file: rel(file), uses }
  })
}).flat()

const sumBy = (arr, fn) => arr.reduce((a, r) => a + fn(r), 0)
const archCounts = pageRows.reduce((m, r) => ((m[r.archetype] = (m[r.archetype] || 0) + 1), m), {})
const totals = {
  routes: pageRows.length,
  modals: sumBy(pageRows, (r) => r.modals),
  components: compRows.length,
  roles: roleKeys.length,
}

// ---- write matrix CSV
const csv = ['route,file,module,archetype,' + roleKeys.join(',')]
for (const r of pageRows) csv.push([r.route, r.file, r.module, r.archetype, ...roleKeys.map((k) => (access(r, k) ? 'Y' : '-'))].join(','))
fs.writeFileSync(path.join(OUT, '01-role-page-matrix.csv'), csv.join('\n') + '\n')

// ---- write inventory md
const L = []
L.push('# 01 Inventory (generated)', '', `Generated by \`docs/ui-overhaul/tools/inventory.mjs\`. Re-run after changes; the \`status\` column is maintained by hand.`, '')
L.push(`**${totals.routes} routes, ${totals.modals} modal/drawer openings, ${totals.components} exported components, ${totals.roles} roles.**`, '')
L.push('## Archetype breakdown', '', '| Archetype | Pages |', '|---|---|')
for (const [k, v] of Object.entries(archCounts).sort((a, b) => b[1] - a[1])) L.push(`| ${k} | ${v} |`)
L.push('', '## Route inventory', '', '| route | page file | module | archetype | gate permission(s) | DataList | raw table | PageHeader | modals | hex | arbitrary | status |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for (const r of pageRows) {
  L.push(`| \`${r.route}\` | \`${r.file}\` | ${r.module} | ${r.archetype} | ${r.gates.map((g) => '`' + g + '`').join(', ') || 'none (any member)'} | ${r.dataList ? 'yes' : ''} | ${r.rawTable ? 'yes' : ''} | ${r.pageHeader ? 'yes' : ''} | ${r.modals || ''} | ${r.hex || ''} | ${r.arb || ''} | ${r.status} |`)
}
L.push('', '## Roles', '', '| role key | name | effective permissions | pages open |', '|---|---|---|---|')
for (const k of roleKeys) {
  const open = pageRows.filter((r) => access(r, k)).length
  L.push(`| ${k} | ${roles[k].name} | ${roles[k].permissions.length} | ${open} / ${pageRows.length} |`)
}
L.push('', 'Full role × page matrix: `01-role-page-matrix.csv` (Y = open to the role, - = hidden or denied).', '')
L.push('## Component inventory', '', 'Exported components with the number of JSX uses outside their own file. `0` means unused.', '', '| component | file | uses |', '|---|---|---|')
for (const c of compRows.sort((a, b) => a.file.localeCompare(b.file))) L.push(`| ${c.name} | \`${c.file}\` | ${c.uses} |`)
fs.writeFileSync(path.join(OUT, '01-inventory.md'), L.join('\n') + '\n')
console.log(JSON.stringify({ totals, archCounts }, null, 1))
