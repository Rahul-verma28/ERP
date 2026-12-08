import { Router } from 'express';
import { z } from 'zod';
import { consoleApi, hasConsole } from '../../kernel/consoleClient';
import { AppError } from '../../kernel/errors';
import { publicRoute } from '../../middleware/auth';
import { validate } from '../../middleware/request';
import { applyLimiter } from '../../middleware/rateLimit';
import { zEmail, zGstin, zMobileIN, zPersonName, zStateCode } from '../../kernel/zodRules';
import { gstinStateMismatch } from '../../contracts/validation';

// "Become a vendor / partner" on the AHEAD website (/partners). The form lives here, on the public
// site; the application is kept only in the Console, which has no public pages of its own. This ERP
// checks the form, limits it per visitor and passes it on as a signed call. Nothing is stored here.

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);

const PartnerApplication = z
  .object({
    kind: z.enum(['vendor', 'partner']),
    name: zPersonName,
    company: optionalText(120),
    email: zEmail,
    mobile: zMobileIN,
    city: optionalText(60),
    stateCode: zStateCode.optional().or(z.literal('').transform(() => undefined)),
    gstin: zGstin.optional().or(z.literal('').transform(() => undefined)),
    message: optionalText(1000),
    /** Left empty by people; a bot fills it */
    website: z.string().max(200).optional(),
  })
  .superRefine((a, ctx) => {
    if (a.kind === 'partner' && !a.company) ctx.addIssue({ code: 'custom', path: ['company'], message: 'Enter your company name' });
    const clash = a.kind === 'partner' ? gstinStateMismatch(a.gstin, a.stateCode) : null;
    if (clash) ctx.addIssue({ code: 'custom', path: ['gstin'], message: clash });
  });

export const publicPartnerApply = Router();

publicPartnerApply.post('/public/partner-applications', publicRoute, applyLimiter, validate(PartnerApplication), async (req, res) => {
  const { website, ...form } = req.body as z.infer<typeof PartnerApplication>;
  // Filled by a bot: thanked as usual, nothing sent
  if (website) return void res.status(201).json({ received: true });
  if (!hasConsole()) throw new AppError('PROVIDER_UNAVAILABLE', 'Applications can’t be sent just now. Please try again later.');
  await consoleApi('POST', '/applications', { ...form, stateCode: form.stateCode ?? null, gstin: form.kind === 'partner' ? (form.gstin ?? null) : null }, 10_000);
  res.status(201).json({ received: true });
});
