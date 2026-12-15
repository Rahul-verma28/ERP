import { Prisma } from '@prisma/client';
import { db } from '../../kernel/db';
import { clean, type SearchSource, type SearchType } from '../ai/contract';

// What AI may use from CRM (see modules/ai/contract.ts for the boundary): customers, suppliers and leads for smart search.
// Everything runs as the asking person, with their role's scope and row-level security.

const city = (a: unknown) => (a && typeof a === 'object' ? ((a as { city?: string }).city ?? null) : null);

export const contactSearch: SearchSource = {
  types: {
    customer: { permission: 'crm.contact.view', owner: true, link: (id) => `/app/m/sales/customers/${id}`, label: 'Customer' },
    supplier: { permission: 'inventory.supplier.view', link: (id) => `/app/m/purchase/suppliers/${id}`, label: 'Supplier' },
    lead: { permission: 'crm.lead.view', owner: true, link: (id) => `/app/m/crm/${id}`, label: 'Lead' },
  },
  table: Prisma.sql`contacts`,
  typeOf: Prisma.sql`r.type::text`,
  where: Prisma.sql`r.is_active`,
  alive: Prisma.sql`EXISTS (SELECT 1 FROM contacts c WHERE c.id = e.entity_id AND c.is_active AND c.type::text = e.entity_type)`,
  load: async (ids) =>
    (await db().contact.findMany({ where: { id: { in: ids } }, select: { id: true, type: true, name: true, companyName: true, address: true, leadSource: true, subject: true, labels: true, ownerId: true } })).map((c) => ({
      type: c.type as SearchType, id: c.id, label: c.name, sub: clean(c.companyName, city(c.address)), ownerId: c.ownerId,
      text: clean(c.type === 'lead' ? 'Lead:' : c.type === 'supplier' ? 'Supplier:' : 'Customer:', c.name, c.companyName, city(c.address), c.leadSource, c.subject, c.labels.join(' ')),
    })),
};
