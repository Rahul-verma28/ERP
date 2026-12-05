import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { db, prisma, withTenant } from '../../kernel/db';
import { JobTally } from '../../kernel/jobs';
import type { TenantCtx } from '../../kernel/context';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import { aiGuard, featureOn, planAi } from './settings';
import { embed, embeddingModel } from './gateway';

// Smart search (AI & Automation design, phase 4): items, customers, suppliers, leads, tickets and
// tasks found by meaning ("red cotton shirt XL", "AC repair Malhotra"), mixed with plain word
// matches. Results are only what the person's role can open, within their own/team scope.

/** Common words that would lift everything */
const STOP = new Set(['the', 'and', 'for', 'with', 'about', 'from', 'that', 'this', 'which', 'what', 'who', 'wala', 'wali', 'ka', 'ki', 'ke', 'hai', 'koi', 'kaun', 'kya', 'mera', 'meri', 'something']);

export type SearchType = 'item' | 'customer' | 'supplier' | 'lead' | 'ticket' | 'task';

const TYPES: Record<SearchType, { permission: string; owner?: boolean; link: (id: string) => string; label: string }> = {
  item: { permission: 'catalog.item.view', link: (id) => `/app/m/catalog/${id}`, label: 'Item' },
  customer: { permission: 'crm.contact.view', owner: true, link: (id) => `/app/m/sales/customers/${id}`, label: 'Customer' },
  supplier: { permission: 'inventory.supplier.view', link: (id) => `/app/m/purchase/suppliers/${id}`, label: 'Supplier' },
  lead: { permission: 'crm.lead.view', owner: true, link: (id) => `/app/m/crm/${id}`, label: 'Lead' },
  ticket: { permission: 'support.ticket.view', owner: true, link: (id) => `/app/m/support/${id}`, label: 'Ticket' },
  task: { permission: 'tasks.task.view', owner: true, link: (id) => `/app/m/tasks/${id}`, label: 'Task' },
};

interface Doc {
  type: SearchType;
  id: string;
  label: string;
  sub: string | null;
  ownerId: string | null;
  text: string;
}

const clean = (...parts: (string | null | undefined)[]) => parts.filter((p) => p && p.trim()).join(' · ').replace(/\s+/g, ' ').trim();
const hash = (s: string) => createHash('sha1').update(s).digest('hex');

/** Ids of records with no vector yet, or changed since theirs was made (oldest first) */
async function staleIds(limit: number) {
  const q = (table: Prisma.Sql, type: Prisma.Sql, extra: Prisma.Sql = Prisma.empty) => db().$queryRaw<{ id: string }[]>`
    SELECT r.id FROM ${table} r LEFT JOIN ai_embeddings e ON e.entity_id = r.id AND e.entity_type = ${type}
     WHERE (e.id IS NULL OR r.updated_at > e.updated_at) ${extra}
     ORDER BY r.updated_at LIMIT ${limit}`;
  const [items, contacts, tickets, tasks] = await Promise.all([
    q(Prisma.sql`items`, Prisma.sql`'item'`, Prisma.sql`AND r.is_active`),
    q(Prisma.sql`contacts`, Prisma.sql`(CASE r.type WHEN 'lead' THEN 'lead' ELSE r.type::text END)`, Prisma.sql`AND r.is_active`),
    q(Prisma.sql`support_tickets`, Prisma.sql`'ticket'`),
    q(Prisma.sql`tasks`, Prisma.sql`'task'`),
  ]);
  return { items: items.map((r) => r.id), contacts: contacts.map((r) => r.id), tickets: tickets.map((r) => r.id), tasks: tasks.map((r) => r.id) };
}

/** What gets embedded for each record (no phone numbers, emails or amounts) */
async function docsToIndex(limit: number): Promise<Doc[]> {
  const ids = await staleIds(limit);
  const [items, contacts, tickets, tasks] = await Promise.all([
    db().item.findMany({ where: { id: { in: ids.items } }, select: { id: true, name: true, sku: true, description: true, hsnSac: true, unit: true, attributes: true } }),
    db().contact.findMany({ where: { id: { in: ids.contacts } }, select: { id: true, type: true, name: true, companyName: true, address: true, leadSource: true, subject: true, labels: true, ownerId: true } }),
    db().supportTicket.findMany({ where: { id: { in: ids.tickets } }, select: { id: true, number: true, subject: true, description: true, category: true, assigneeId: true } }),
    db().task.findMany({ where: { id: { in: ids.tasks } }, select: { id: true, title: true, description: true, labels: true, assigneeId: true } }),
  ]);
  const city = (a: unknown) => (a && typeof a === 'object' ? ((a as { city?: string }).city ?? null) : null);
  return [
    ...items.map((i) => ({ type: 'item' as const, id: i.id, label: i.name, sub: clean(i.sku, i.hsnSac ? `HSN ${i.hsnSac}` : null), ownerId: null, text: clean('Item:', i.name, i.description, i.sku, i.unit, Object.values((i.attributes ?? {}) as Record<string, string>).join(' ')) })),
    ...contacts.map((c) => ({ type: (c.type === 'lead' ? 'lead' : c.type) as SearchType, id: c.id, label: c.name, sub: clean(c.companyName, city(c.address)), ownerId: c.ownerId, text: clean(c.type === 'lead' ? 'Lead:' : c.type === 'supplier' ? 'Supplier:' : 'Customer:', c.name, c.companyName, city(c.address), c.leadSource, c.subject, c.labels.join(' ')) })),
    ...tickets.map((t) => ({ type: 'ticket' as const, id: t.id, label: `${t.number} · ${t.subject}`, sub: t.category, ownerId: t.assigneeId, text: clean('Support ticket:', t.subject, t.description?.slice(0, 600), t.category) })),
    ...tasks.map((t) => ({ type: 'task' as const, id: t.id, label: t.title, sub: t.labels.join(', ') || null, ownerId: t.assigneeId, text: clean('Task:', t.title, t.description?.slice(0, 600), t.labels.join(' ')) })),
  ].filter((d) => d.text);
}

/** Index one business: new and changed records, in order, a few hundred at a time */
export async function indexTenant(tenantId: string, max = 256) {
  const model = await embeddingModel();
  if (!model) return 0;
  return withTenant({ kind: 'system', tenantId }, async () => {
    // Re-index everything when the embedding model changes
    // A new model, or rows from before words were kept: made again
    await db().aiEmbedding.deleteMany({ where: { OR: [{ modelKey: { not: model.model.key } }, { content: '' }] } });
    // Records deleted or switched off since: their vectors go too
    await db().$executeRaw`DELETE FROM ai_embeddings e WHERE (e.entity_type = 'item' AND NOT EXISTS (SELECT 1 FROM items i WHERE i.id = e.entity_id AND i.is_active))
      OR (e.entity_type IN ('customer', 'supplier', 'lead') AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = e.entity_id AND c.is_active AND c.type::text = e.entity_type))
      OR (e.entity_type = 'ticket' AND NOT EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = e.entity_id))
      OR (e.entity_type = 'task' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.entity_id))`;
    const docs = (await docsToIndex(max)).slice(0, max);
    const known = new Map((await db().aiEmbedding.findMany({ where: { entityId: { in: docs.map((d) => d.id) } }, select: { entityId: true, contentHash: true } })).map((e) => [e.entityId, e.contentHash]));
    const todo = docs.filter((d) => known.get(d.id) !== hash(d.text));
    if (!todo.length) return 0;
    const { vectors, modelKey } = await embed(tenantId, null, todo.map((d) => d.text), 'index');
    for (const [i, d] of todo.entries()) {
      const data = { modelKey, contentHash: hash(d.text), content: d.text.slice(0, 2000), label: d.label.slice(0, 200), sub: d.sub?.slice(0, 200) ?? null, ownerId: d.ownerId, vector: vectors[i], updatedAt: new Date() };
      await db().aiEmbedding.upsert({ where: { tenantId_entityType_entityId: { tenantId, entityType: d.type, entityId: d.id } }, create: { tenantId, entityType: d.type, entityId: d.id, ...data }, update: data });
    }
    return todo.length;
  });
}

/** Worker: every business with AI and smart search on gets its new records indexed */
export async function runSearchIndex() {
  const tally = new JobTally();
  const on = await prisma.aiSettings.findMany({ where: { enabled: true }, select: { tenantId: true, features: true } });
  let done = 0;
  for (const s of on) {
    if (!featureOn(s, 'search')) continue;
    const ent = await getEntitlements(s.tenantId).catch(() => null);
    if (!ent || ent.modules.ai.status !== 'active' || !(await planAi(s.tenantId)).features.includes('search')) continue;
    await tally.item(`search index ${s.tenantId}`, async () => {
      done += await indexTenant(s.tenantId);
    });
  }
  tally.note(done > 0 && `${done} record${done === 1 ? '' : 's'} indexed for smart search`);
  return tally;
}

/**
 * Smart search for one person: their words as a vector against the business's records (cosine),
 * plus a boost when the words appear in the name; only types and records they may open.
 */
export async function smartSearch(ctx: TenantCtx, q: string, limit = 20) {
  await withTenant(ctx, () => aiGuard(ctx, 'search'));
  const perms = await getRolePermissions(ctx.roleId);
  const allowed = (Object.keys(TYPES) as SearchType[]).filter((t) => perms.has(TYPES[t].permission));
  if (!allowed.length) return { data: [], indexed: 0 };
  const { vectors } = await embed(ctx.tenantId, ctx.userId, [q], 'search');
  const vec = vectors[0];
  return withTenant(ctx, async () => {
    const own = allowed.filter((t) => TYPES[t].owner && perms.get(TYPES[t].permission) === 'own');
    const like = `%${q.replace(/[%_]/g, '').slice(0, 60)}%`;
    // Words of 3+ letters (or with a digit, like A4) that appear in a record lift it (hybrid with the meaning match)
    const words = [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => (w.length >= 3 || (w.length >= 2 && /\d/.test(w))) && !STOP.has(w)))].slice(0, 8).map((w) => `%${w}%`);
    const rows = await db().$queryRaw<{ entity_type: SearchType; entity_id: string; label: string; sub: string | null; score: number }[]>`
      SELECT e.entity_type, e.entity_id, e.label, e.sub,
             (SELECT sum(a * b) FROM unnest(e.vector, ${vec}::real[]) AS t(a, b))
               + CASE WHEN e.label ILIKE ${like} THEN 0.15 ELSE 0 END
               + LEAST(0.3, 0.1 * (SELECT count(*) FROM unnest(${words}::text[]) AS w(p) WHERE e.content ILIKE w.p)) AS score
        FROM ai_embeddings e
       WHERE e.entity_type IN (${Prisma.join(allowed)})
         ${own.length ? Prisma.sql`AND (e.entity_type NOT IN (${Prisma.join(own)}) OR e.owner_id = ${ctx.userId}::uuid)` : Prisma.empty}
       ORDER BY score DESC
       LIMIT ${limit}`;
    const indexed = await db().aiEmbedding.count();
    // Keep what is close to the best match; the rest is noise
    const top = rows.length ? Number(rows[0].score) : 0;
    return {
      data: rows.filter((r) => Number(r.score) >= Math.max(0.45, top - 0.1)).map((r) => ({ type: r.entity_type, typeLabel: TYPES[r.entity_type].label, id: r.entity_id, label: r.label, sub: r.sub, link: TYPES[r.entity_type].link(r.entity_id), score: Math.round(Number(r.score) * 100) / 100 })),
      indexed,
    };
  });
}
