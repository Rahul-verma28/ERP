// Runs the same counts as check-ui.mjs on the tree at a git commit (default 4819b90, the start of the pass),
// so before and after numbers use one method. Usage (repo root): node docs/ui-overhaul/tools/compare-baseline.mjs [commit]
import { execSync } from 'node:child_process'
const commit = process.argv[2] || '4819b90'
const RULES = {
  rawPaletteColour: /(?<![\w-])(?:dark:)?(?:bg|text|border|ring|from|to|via|fill|stroke|outline|shadow|divide|placeholder)-(?:red|green|emerald|amber|yellow|blue|sky|indigo|violet|purple|rose|slate|gray|zinc|orange|teal|cyan|pink|lime|stone|neutral)-\d{2,3}/g,
  hexInCode: /#[0-9a-fA-F]{6}\b/g,
  arbitraryTextSize: /text-\[\d+(?:\.\d+)?px\]/g,
  arbitraryRadius: /rounded-\[\d+(?:\.\d+)?px\]/g,
  arbitraryZIndex: /z-\[\d+\]/g,
  inlineStyle: /style=\{\{/g,
}
const EXCL = /components\/marketing\/|app\/page\.tsx$|app\/print\/|app\/\(legal\)\/|apple-icon\.tsx$|opengraph-image\.tsx$|app\/layout\.tsx$|sales-doc-view\.tsx$|thermal-receipt\.tsx$|doc-preview\.tsx$|oauth-buttons\.tsx$|logo-upload\.tsx$/
const files = execSync(`git ls-tree -r --name-only ${commit} -- frontend/app frontend/components`, { encoding: 'utf8' }).split('\n').filter((f) => /\.tsx$/.test(f) && !EXCL.test(f))
const counts = Object.fromEntries(Object.keys(RULES).map((k) => [k, 0]))
let rawTableFiles = 0
for (const f of files) {
  const src = execSync(`git show ${commit}:${f}`, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  for (const [k, re] of Object.entries(RULES)) counts[k] += (src.match(re) || []).length
  if (/<table\b/.test(src)) rawTableFiles++
}
console.log(JSON.stringify({ commit, files: files.length, ...counts, rawTableFiles }, null, 1))
