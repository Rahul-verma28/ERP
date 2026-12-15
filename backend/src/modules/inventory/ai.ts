import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { db } from '../../kernel/db';
import { app, limit, tool, type ToolDef } from '../ai/contract';

// What AI may use from Inventory (see modules/ai/contract.ts for the boundary): stock on hand and reorder levels for Ask AHEAD.
// Everything runs as the asking person, with their role's scope and row-level security.

export const inventoryTools: ToolDef[] = [
  tool({
    name: 'stock_levels',
    status: 'Checking stock',
    description: 'Stock on hand for items that track stock, with the reorder level. Can show only items below reorder level.',
    module: 'inventory',
    permission: 'inventory.stock.view',
    args: z.object({ item: z.string().max(80).optional(), lowOnly: z.boolean().default(false), limit: limit(20) }),
    parameters: { type: 'object', properties: { item: { type: 'string', description: 'Part of the item name or SKU' }, lowOnly: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 20 } } },
    run: async (_ctx, a) => {
      const rows = await db().$queryRaw<{ id: string; name: string; unit: string; qty: string; reorder: string | null }[]>`
        SELECT i.id, i.name, i.unit, COALESCE(SUM(b.quantity), 0)::text AS qty, i.reorder_level::text AS reorder
          FROM items i LEFT JOIN stock_balances b ON b.item_id = i.id
         WHERE i.track_stock AND i.is_active ${a.item ? Prisma.sql`AND (i.name ILIKE ${`%${a.item}%`} OR i.sku ILIKE ${`%${a.item}%`})` : Prisma.empty}
         GROUP BY i.id
        ${a.lowOnly ? Prisma.sql`HAVING i.reorder_level IS NOT NULL AND COALESCE(SUM(b.quantity), 0) < i.reorder_level` : Prisma.empty}
         ORDER BY ${a.lowOnly ? Prisma.sql`COALESCE(SUM(b.quantity), 0) - i.reorder_level` : Prisma.sql`i.name`} LIMIT ${a.limit}`;
      return {
        data: rows.map((r) => ({ item: r.name, inStock: `${Number(r.qty)} ${r.unit}`, reorderLevel: r.reorder === null ? null : `${Number(r.reorder)} ${r.unit}` })),
        sources: rows.slice(0, 5).map((r) => ({ label: r.name, link: app(`/app/m/inventory/items/${r.id}`) })),
      };
    },
  }),
];
