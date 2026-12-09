// Removes top-level exported functions by name (with their doc comment) after a zero-reference check.
// Usage: node docs/ui-overhaul/tools/remove-dead.mjs <file> <Name> [<Name>...]   (run from frontend/)
import fs from 'node:fs'
const [file, ...names] = process.argv.slice(2)
let lines = fs.readFileSync(file, 'utf8').split('\n')
for (const name of names) {
  const start = lines.findIndex((l) => new RegExp(`^export function ${name}\\b`).test(l))
  if (start < 0) { console.log(`not found: ${name}`); continue }
  let depth = 0, end = start, opened = false
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') { depth++; opened = true }
      if (ch === '}') depth--
    }
    if (opened && depth === 0) { end = i; break }
  }
  let from = start
  while (from > 0 && /^\s*(\/\/|\/\*\*|\*|\*\/)/.test(lines[from - 1])) from--
  lines.splice(from, end - from + 1)
  console.log(`removed ${name}: lines ${from + 1}-${end + 1}`)
}
fs.writeFileSync(file, lines.join('\n'), 'utf8')
