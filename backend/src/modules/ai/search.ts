import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { db, prisma, withTenant } from '../../kernel/db';
import { JobTally } from '../../kernel/jobs';
import type { TenantCtx } from '../../kernel/context';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import { aiGuard, featureOn, planAi } from './settings';
import { embed, embeddingModel } from './gateway';
import type { SearchDoc, SearchSource, SearchType, SearchTypeInfo } from './contract';
import { itemSearch } from '../catalog/ai';
import { contactSearch } from '../crm/ai';
import { ticketSearch } from '../support/ai';
import { taskSearch } from '../tasks/ai';

// Smart search (AI & Automation design, phase 4): items, customers, suppliers, leads, tickets and
// tasks found by meaning ("red cotton shirt XL", "AC repair Malhotra"), mixed with plain word
// matches. Results are only what the person's role can open, within their own/team scope.

/** Common words that would lift everything */
const STOP = new Set(['the', 'and', 'for', 'with', 'about', 'from', 'that', 'this', 'which', 'what', 'who', 'wala', 'wali', 'ka', 'ki', 'ke', 'hai', 'koi', 'kaun', 'kya', 'mera', 'meri', 'something']);

export type { SearchType } from './contract';

/** What each module lets smart search find (its own ai.ts says how) */
const SOURCES: SearchSource[] = [itemSearch, contactSearch, ticketSearch, taskSearch];
const TYPES = Object.assign({}, ...SOURCES.map((s) => s.types)) as Record<SearchType, SearchTypeInfo>;

const hash = (s: string) => createHash('sha1').update(s).digest('hex');

/** Records with no vector yet, or changed since theirs was made (oldest first), as their documents */
async function docsToIndex(limit: number): Promise<SearchDoc[]> {
  const docs = await Promise.all(
    SOURCES.map(async (src) => {
      const ids = await db().$queryRaw<{ id: string }[]>`
        SELECT r.id FROM ${src.table} r LEFT JOIN ai_embeddings e ON e.entity_id = r.id AND e.entity_type = ${src.typeOf}
         WHERE (e.id IS NULL OR r.updated_at > e.updated_at) AND ${src.where}
         ORDER BY r.updated_at LIMIT ${limit}`;
      return ids.length ? src.load(ids.map((r) => r.id)) : [];
    }),
  );
  return docs.flat().filter((d) => d.text);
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
    for (const src of SOURCES) {
      await db().$executeRaw`DELETE FROM ai_embeddings e WHERE e.entity_type IN (${Prisma.join(Object.keys(src.types))}) AND NOT (${src.alive})`;
    }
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
