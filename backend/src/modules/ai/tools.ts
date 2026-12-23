import { loadTeamUsers } from '../../kernel/query';
import type { TenantCtx } from '../../kernel/context';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import { billingTools } from '../billing/ai';
import { inventoryTools } from '../inventory/ai';
import { purchaseTools } from '../purchase/ai';
import { financeTools } from '../finance/ai';
import { taskTools } from '../tasks/ai';
import { supportTools } from '../support/ai';
import { bookingTools } from '../bookings/ai';
import type { Source, ToolDef } from './contract';
import { readSettings } from './settings';
import type { ToolSpec } from './providers/openaiCompatible';

export type { Source, ToolResult } from './contract';

// Ask AHEAD's tools: one registry of read-only tools. Each business module writes its own in its
// `ai.ts` (see contract.ts); this file only lists them, picks the ones a person may use, and runs
// one as that person with the data scope their role has for its permission (own / team / branch /
// all) and row-level security. The model never sees the database; nothing here writes.

const tools: ToolDef[] = [...billingTools, ...inventoryTools, ...purchaseTools, ...financeTools, ...taskTools, ...supportTools, ...bookingTools];

export const TOOL_NAMES = tools.map((t) => t.name);

/** The tools this person may use now: module open on the plan, and their role has the permission */
export async function toolsFor(ctx: TenantCtx) {
  const [ent, perms] = await Promise.all([getEntitlements(ctx.tenantId), getRolePermissions(ctx.roleId)]);
  return tools.filter((t) => ent.modules[t.module]?.status !== 'inactive' && perms.has(t.permission));
}

export const specsOf = (list: { name: string; description: string; parameters: Record<string, unknown> }[]): ToolSpec[] => list.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));

/** Bank account, card, Aadhaar and PAN numbers never reach a model */
export function maskSensitive(text: string): string {
  return text
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN hidden]')
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[card hidden]')
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[number hidden]')
    .replace(/\b\d{9,18}\b/g, '[number hidden]');
}

/** Run one call the model asked for, as the person, with their scope for that tool */
export async function runTool(ctx: TenantCtx, name: string, rawArgs: string): Promise<{ ok: boolean; result: string; sources: Source[]; status: string }> {
  const t = (await toolsFor(ctx)).find((x) => x.name === name);
  if (!t) return { ok: false, result: JSON.stringify({ error: `No tool ${name} for this person` }), sources: [], status: 'Checking' };
  let args: unknown;
  try {
    args = t.args.parse(rawArgs ? JSON.parse(rawArgs) : {});
  } catch {
    return { ok: false, result: JSON.stringify({ error: 'Arguments were not valid; check the field names and formats' }), sources: [], status: t.status };
  }
  const perms = await getRolePermissions(ctx.roleId);
  const scope = perms.get(t.permission) as TenantCtx['scope'];
  const scoped: TenantCtx = { ...ctx, scope, teamUserIds: scope === 'team' ? await loadTeamUsers(ctx.tenantId, ctx.memberId, ctx.userId) : undefined };
  const out = await t.run(scoped, args, { hideAmounts: (await readSettings(ctx.tenantId)).hideAmounts });
  const text = maskSensitive(JSON.stringify(out.data));
  return { ok: true, result: text.length > 6000 ? `${text.slice(0, 6000)}…(cut)` : text, sources: out.sources, status: t.status };
}
