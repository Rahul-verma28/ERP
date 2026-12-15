import { z } from 'zod';
import { db } from '../../kernel/db';
import { app, DAY, Day, istToday, tool, type ToolDef } from '../ai/contract';

// What AI may use from Calendar & Bookings (see modules/ai/contract.ts for the boundary): a day's appointments for Ask AHEAD.
// Everything runs as the asking person, with their role's scope and row-level security.

export const bookingTools: ToolDef[] = [
  tool({
    name: 'appointments',
    status: 'Checking appointments',
    description: 'Appointments on one day (default today) with time, service, customer and status.',
    module: 'bookings',
    permission: 'bookings.appointment.view',
    args: z.object({ date: Day.optional() }),
    parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' } } },
    run: async (_ctx, a) => {
      const d = a.date ?? istToday();
      const from = new Date(`${d}T00:00:00+05:30`);
      const rows = await db().appointment.findMany({ where: { kind: 'appointment', startAt: { gte: from, lt: new Date(from.getTime() + DAY) } }, orderBy: { startAt: 'asc' }, take: 50 });
      return {
        data: { date: d, appointments: rows.map((x) => ({ time: new Date(x.startAt.getTime() + 330 * 60_000).toISOString().slice(11, 16), service: x.title, customer: x.guestName, status: x.status })) },
        sources: [{ label: 'Calendar', link: app('/app/m/bookings') }],
      };
    },
  }),
];
