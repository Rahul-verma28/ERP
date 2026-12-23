import { Router } from 'express';
import { z } from 'zod';
import { consoleApi } from '../../kernel/consoleClient';
import { db, withTenant } from '../../kernel/db';
import { publicRoute, requirePermission, tenantAuth } from '../../middleware/auth';
import { validate } from '../../middleware/request';
import { publicLimiter } from '../../middleware/rateLimit';

// The owner's Plan & billing and the plans on the signup page. AHEAD's plans, bills and invoices
// live in the Console; this ERP only passes the owner's requests on (signed) for their own business.

export const publicPlans = Router();

publicPlans.get('/billing/plans', publicRoute, publicLimiter, async (_req, res) => {
  res.json(await consoleApi('GET', '/plans'));
});

publicPlans.get('/public/coupons/:code', publicRoute, publicLimiter, validate(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, 'Use letters and digits') }), 'params'), async (req, res) => {
  res.json(await consoleApi('GET', `/coupons/${encodeURIComponent(String(req.params.code))}`));
});

const router = Router();
router.use('/billing', ...tenantAuth);

const Order = z.object({
  planKey: z.string().min(1, 'Choose a plan').max(40),
  cycle: z.enum(['monthly', 'yearly']),
  extraUsers: z.number().int().min(0).max(500).default(0),
  couponCode: z.string().trim().toUpperCase().max(20).nullish(),
});

router.get('/billing', requirePermission('tenant.billing.view'), async (req, res) => {
  res.json(await consoleApi('GET', `/businesses/${req.ctx!.tenantId}/billing`));
});
router.post('/billing/quote', requirePermission('tenant.billing.view'), validate(Order), async (req, res) => {
  res.json(await consoleApi('POST', `/businesses/${req.ctx!.tenantId}/billing/quote`, req.body));
});
router.post('/billing/orders', requirePermission('tenant.billing.edit'), validate(Order), async (req, res) => {
  res.status(201).json(await consoleApi('POST', `/businesses/${req.ctx!.tenantId}/billing/orders`, req.body));
});
router.post('/billing/orders/:id/link', requirePermission('tenant.billing.edit'), validate(z.object({ id: z.string().uuid() }), 'params'), async (req, res) => {
  res.json(await consoleApi('POST', `/businesses/${req.ctx!.tenantId}/billing/orders/${String(req.params.id)}/link`));
});
router.get('/billing/invoices/:id', requirePermission('tenant.billing.view'), validate(z.object({ id: z.string().uuid() }), 'params'), async (req, res) => {
  res.json(await consoleApi('GET', `/businesses/${req.ctx!.tenantId}/invoices/${String(req.params.id)}`));
});

// Extra AI credits (Settings › AI): the price, one waiting order, and for a partner's client a
// request to the partner, who bills it.
const Credits = z.object({ credits: z.number({ message: 'Enter how many credits' }).int('Enter a whole number').min(100, 'At least 100 credits').max(1_000_000, 'At most 10,00,000 credits at a time') });

router.get('/billing/credits', requirePermission('tenant.billing.view'), async (req, res) => {
  res.json(await consoleApi('GET', `/businesses/${req.ctx!.tenantId}/credits`));
});
router.post('/billing/credits/quote', requirePermission('tenant.billing.view'), validate(Credits), async (req, res) => {
  res.json(await consoleApi('POST', `/businesses/${req.ctx!.tenantId}/credits/quote`, req.body));
});
router.post('/billing/credits/orders', requirePermission('tenant.billing.edit'), validate(Credits), async (req, res) => {
  res.status(201).json(await consoleApi('POST', `/businesses/${req.ctx!.tenantId}/credits/orders`, req.body));
});
router.post('/billing/credits/ask', requirePermission('tenant.billing.edit'), validate(Credits), async (req, res) => {
  const ctx = req.ctx!;
  const by = await withTenant(ctx, async () => (await db().user.findUnique({ where: { id: ctx.userId }, select: { name: true } }))?.name ?? 'The owner');
  res.status(201).json(await consoleApi('POST', `/businesses/${ctx.tenantId}/credits/ask`, { ...req.body, by }));
});

export default router;
