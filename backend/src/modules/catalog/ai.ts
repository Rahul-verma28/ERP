import { Prisma } from '@prisma/client';
import { db } from '../../kernel/db';
import { clean, type SearchSource } from '../ai/contract';

// What AI may use from Products & Services (see modules/ai/contract.ts for the boundary): items for smart search, and the item a bill line names (bill capture).
// Everything runs as the asking person, with their role's scope and row-level security.

export const itemSearch: SearchSource = {
  types: { item: { permission: 'catalog.item.view', link: (id) => `/app/m/catalog/${id}`, label: 'Item' } },
  table: Prisma.sql`items`,
  typeOf: Prisma.sql`'item'`,
  where: Prisma.sql`r.is_active`,
  alive: Prisma.sql`EXISTS (SELECT 1 FROM items i WHERE i.id = e.entity_id AND i.is_active)`,
  load: async (ids) =>
    (await db().item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true, description: true, hsnSac: true, unit: true, attributes: true } })).map((i) => ({
      type: 'item' as const, id: i.id, label: i.name, sub: clean(i.sku, i.hsnSac ? `HSN ${i.hsnSac}` : null), ownerId: null,
      text: clean('Item:', i.name, i.description, i.sku, i.unit, Object.values((i.attributes ?? {}) as Record<string, string>).join(' ')),
    })),
};

const itemSelect = { id: true, name: true, unit: true } as const;

/** The active item a bill line names: the exact name, else a word of it (within the same HSN heading) */
export async function findItem(description: string, hsnSac: string | null) {
  if (!description) return null;
  const word = description.split(/\s+/).find((w) => w.length > 2) ?? description;
  return (
    (await db().item.findFirst({ where: { isActive: true, name: { equals: description.trim(), mode: 'insensitive' } }, select: itemSelect })) ??
    (await db().item.findFirst({ where: { isActive: true, name: { contains: word, mode: 'insensitive' }, ...(hsnSac ? { hsnSac: { startsWith: hsnSac.slice(0, 4) } } : {}) }, select: itemSelect }))
  );
}
