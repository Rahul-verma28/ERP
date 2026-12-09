// Dumps every ERP role's effective permission keys (grants expanded, deny applied) as JSON.
// Run from backend/: npx tsx ../docs/ui-overhaul/tools/role-matrix.ts > ../docs/ui-overhaul/tools/role-matrix.json
import { ROLES, expandGrants } from '../../../backend/src/contracts/roles'
import { PERMISSIONS } from '../../../backend/src/contracts/permissions'

const all = PERMISSIONS.map((p: { key: string }) => p.key)
const out: Record<string, { name: string; permissions: string[] }> = {}
for (const role of ROLES) {
  const granted = expandGrants(role)
  const keys = new Set<string>()
  if (granted.has('*')) all.forEach((k) => keys.add(k))
  for (const k of all) if (granted.has(k) && granted.get(k) !== undefined) keys.add(k)
  for (const d of (role as { deny?: string[] }).deny ?? []) keys.delete(d)
  out[role.key] = { name: role.name, permissions: [...keys].sort() }
}
process.stdout.write(JSON.stringify(out, null, 1))
