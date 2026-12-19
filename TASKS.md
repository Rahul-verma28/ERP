# AHEAD ERP — Status and what is left

Updated 9 Dec 2026. The full build history up to 8 Nov 2026, with every step and test count, is in
[docs/history/TASKS-until-2026-11-08.md](docs/history/TASKS-until-2026-11-08.md); later work is in `git log`.

Legend: `[x]` done · `[~]` partly done · `[ ]` not started

## How the code is laid out

- Two products in two repositories:
  - **ERP** (this repo): `backend` (Express 5, Prisma 6, PostgreSQL 18 with row-level security) and `frontend` (Next.js 16), plus the public website.
  - **ERP-console**: `console-api` and `console-web`, the AHEAD team's control room.
- The ERP opens modules only from a signed licence. It takes changes from the Console only through signed provisioning calls.
- Day-to-day work happens on `ai-automation`. **Only the `prod` branch of each repo is live.** To deploy, merge into `prod` in both repos, push, then run `bash deploy/ship.sh`.
- Shared field rules live in `backend/src/contracts`. A copy sits in `ERP-console/backend/src/contracts`; sync it after changing them.

## Done

**Platform**
- [x] Sign-up and sign-in: mobile OTP, password, two-step, sessions, lockout, and email confirmation.
- [x] Google and Microsoft sign-in and signup, plus connect or disconnect them in My account (buttons show only when the keys are set).
- [x] Signup in 3 screens, with unfinished signups reported to the Console.
- [x] Roles: 22 built-in plus custom roles, with field access and team scope everywhere.
- [x] Tenancy and data: RLS on every tenant table, audit log, file storage (S3), outbox, and background jobs.

**ERP modules**
- [x] Sales and billing, POS counter, inventory, purchase, and catalogue and price lists.
- [x] Finance (books and reports), HR and payroll, CRM (pipelines and deals), tasks, and bookings.
- [x] Customer service and the customer portal.
- [x] Dashboard with module tabs, plus a Report Centre.

**Settings**
- [x] Organisation, branding, and documents with live preview.
- [x] Taxes (e-way bill and e-invoice JSON), payments with UPI QR, users and security, and data import and export.

**AI and automation**
- [x] AI phases 1–6:
  - Gateway with credits.
  - Ask AHEAD with voice.
  - Bill capture from a photo or PDF.
  - Smart search.
  - Morning summary and writing help.
- [x] Auto reminders: 9 switches with a "What was sent" log.

**Console**
- [x] Businesses, onboarding and handover, plans and prices, coupons, and billing (orders, invoices, renewals, credit notes).
- [x] Partners with monthly bills, applications, unfinished signups, AI routing, settings, analytics, and system health.
- [x] Vendor and partner pages show only their own things (no team-only columns or tabs), with demo sellers seeded.
- [x] The Console has no public pages. "Become a vendor / partner" lives on the website at `/partners` and reaches the Console as a signed call.

**Website**
- [x] Homepage, SEO, sitemap, and privacy and terms pages.

**Production**
- [x] One server with Docker Compose and Caddy (HTTPS).
- [x] Database backup on every deploy (last 7 kept).

## Waiting for a decision

- [ ] Module switches (M1–M7): the client turns modules on or off at signup and in Settings › Modules. This is a proposal only.
- [ ] Should vendors and partners keep signing in to the Console, or is it for the AHEAD team only?
- [ ] Should `main` catch up with `ai-automation` / `prod`?

## Not built yet

**AI** (plan from the client's "Challenge and its solution" doc: [docs/ai/doc-ai-plan.md](docs/ai/doc-ai-plan.md))
- [x] Phase A: AI safety and quality checks (injection guard, leak guard, flags, quality report, bigger eval set).
- [x] AI Foundation: business modules own what AI reads (`<module>/ai.ts`), the engine stays out of business tables; `npm run ai:check`.
- [x] AI inbox, Collections and promises to pay: parked on 15 Dec (they repeated Auto reminders, Reorder and CRM notes; see `docs/ai/ai-inbox-collections.md`). Kept: payment Auto reminders now update Last reminder on the Dues page.
- [ ] Phases B–G: predictions, CRM intelligence, document and data intelligence, AI prepares and you approve, proof of value, customer health score.
- [x] Phase 7 (plan phase H), simplified 19 Dec 2026: extra AI credits from the Console (+ Credits: an order at ₹0.10 a credit, or free by Admin), used after the plan credits and never expiring. Console AI is now Usage first, plus an Admin-only Models page; plans hold only AI credits a month. Own AI key (BYOK) dropped.
- [x] AI failures, 19 Dec 2026: no balance (402), a wrong or missing key and an unreachable provider stop at once with "AI is paused on AHEAD’s side… No credits were used" (the provider's other models are not tried); a model the provider no longer has (404/400) rests 30 min and its backup answers; no new attempt after 90 s. The ERP tells the Console (`/ai-health`, at once and every hour) and Admin sees a red banner on AI › Usage and Models. Owners get the "credits running low" note and email at 80% and when used up (the Settings › AI switch did nothing before). Embedding costs now count in the right credit period. Models table shows jobs, ₹ per 1M tokens, credits per 1M and this month's tokens and cost. Open: a second provider as backup if OpenRouter is down.
- [x] Console AI › Models, 19 Dec 2026: the models list is the shared DataList (search, In use / Not used / Inactive / Problem tabs, filters by what it is for and price, pages, CSV). Add model: pick from the provider's own list (OpenRouter, read without a key) and prices, size and abilities fill in; "What it is for" sets tools, images and voice by itself. Rerank and text-to-speech are not offered (nothing uses them).
- [ ] Later: AI inbox and an MCP server.

**Console**
- [ ] Enterprise quote screen.
- [ ] Coupons that repeat on every renewal.
- [ ] IP lock for Console sign-in.

**Purchase batch 2**
- [ ] TDS on purchases (194Q/194C), GSTR-2B match, RFQ and supplier quotes.
- [ ] PO approval, recurring bills, revaluing stock when the bill price differs, and print or send a PO.

**Inventory**
- [ ] Quality inspection, kits, rack and bin, manufacturing, and job work.

**CRM**
- [ ] Follow-up desk, auto-assign, and inbound leads.

**Industries**
- [ ] More industry templates, such as restaurant (KOT), jewellery, clinic, school fees, and garage job cards.

**Hardware**
- [ ] Device bridge (ESC/POS printer, cash drawer, labels) and biometric attendance import. A USB scanner in keyboard mode already works.

**Hardening**
- [ ] Playwright end-to-end tests, k6 load test, OWASP review, and an Idempotency-Key store for money POSTs.
- [ ] CI/CD with GitHub Actions, and a staging server.
- [ ] Scheduled database backups kept off the server, and a restore drill.

**Later**
- [ ] Redis + BullMQ instead of the in-process worker, mobile apps, and a self-hosted ERP with a licence file.

## Before go-live

- [ ] Google and Microsoft OAuth keys in the server `.env` (`GOOGLE_*`, `MICROSOFT_*`); the redirect address is `<site>/api/v1/auth/oauth/<google|microsoft>/callback`.
- [ ] Razorpay live keys, and the webhook `payment_link.paid` registered (payments are recorded by hand until then).
- [ ] AHEAD's real billing details in Console › Settings.
- [ ] A real domain in place of the temporary `sslip.io` addresses.
- [ ] Proper mail and SMS providers (Amazon SES, DLT-registered SMS, WhatsApp) in place of the temporary ones.
- [ ] A practising CA to check:
  - the GST decisions in the 2026-11-07 section of the history file;
  - the GST sheet layout;
  - the bill of supply format;
  - the stock valuation method.
- [ ] A real upload of an e-way bill and an e-invoice. The signed e-invoice QR needs a GSP API account.
