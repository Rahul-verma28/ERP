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

**One look for every page (25 Dec, no new page)**
- [x] One set of page blocks (`components/ui/blocks.tsx`): title, tabs, number cards, card heading, progress bar and view switch; every page draws them, and `/ui-showcase` shows them.
- [x] Same card corners and shadow, same header row on hand-made tables, plain list titles, and no second way back beside the breadcrumb.
- [x] The menu follows the business's own word for customers, as the page already did.
- [x] POS: Pay stays in view on a laptop, and the counter fits a phone with a "View bill" button; the close-shift form scrolls into view.
- [x] Popups: the title and the Save row stay in view while a long form scrolls; Cancel looks the same in each of them.
- [x] Phone: record pages, breadcrumb and step bars fit 375 px. Grey text and dark buttons are readable in all 9 themes.
- [x] Every menu page opened as Cashier, Manager and Employee: none failed.

**Form check (24 Dec, existing forms filled with real data: save, reopen, change, delete)**
- Fixed, could not be saved or changed: offers, assessments, onboarding, checklists and employee documents; a ticket edited from its own page.
- Fixed, lost what was typed: message text in Settings > Notifications when a switch was saved with it; stock typed for one kind of entry going out with another; a checklist step or skill not yet added.
- Fixed, blocked a normal case: a part payment from a bill (customer and supplier).
- One open offer for each candidate. A broken link shows "Not found". Errors name the field. Saved mobiles show their 10 digits.
- [x] Payroll run worked out, adjusted, paid, undone and deleted for 9 people; a loan can now be edited (`PUT /hr/loans/:id`), its agreement opened, and overtime no longer counts twice in the payroll CSV.
- [x] Stock count file: a blank Counted leaves the stock alone (it was read as 0); repeated items, text and wrong dates are refused; the count page is linked from Stock and gives a count sheet to fill.
- [x] Saved proofs and bills can be opened again on receipts, supplier payments, purchases, stock entries, income and sales invoices; deleting an attached file asks first; a phone can pick a gallery photo or PDF of a bill.
- [x] Suppliers can be deleted (`DELETE /suppliers/:id`, unused only) or made inactive (nothing owed either way); inactive customers can be made active again.
- [x] Email, mobile, password and two-step changed end to end; the email and mobile box can send a new code or go back to change the address.
- [x] Reversing a supplier payment from the bill asks first; amounts in server messages use Indian commas (`kernel/money.ts`).
- Not checked by hand: counting items kept in batches (the demo has none), and the leave proof, appointment file, resume and employee photo boxes (same shared file box as the ones checked).

**Screen check (23 Dec, every existing page, no new feature)**

- [x] Every page opened on desktop and phone widths, as Owner, Manager, Cashier and Employee, and in an empty business; forms submitted empty.
- [x] Tall dialogs scroll, wrong links and crashes show a clear page with the menu, endless spinners now offer Retry, and forms a role cannot save no longer open.

**Module scenarios (23 Dec, `backend/src/__tests__/moduleScenarios.test.ts`)**
- [x] Sales: a quotation opens again when its draft or invoice goes; rounding and free goods carry over; no future payment dates; an advance can't be used twice; part returns go back to the right batch.
- [x] Sales, second round: a challan's goods can be returned after billing; a draft from an order or challan keeps to its quantities; no future-dated invoices, challans or advances; an e-invoice over 24 hours old needs a credit note; Issue, Convert and Challan run once when pressed twice.
- [x] Purchase: Record refund when the supplier owes you; the bill file stays on posting; two people can't pay one bill at once; a full return leaves nothing due; cheque and bank payments need a reference.
- [x] Purchase and stock, second round: ₹10,000 cash a day per supplier counts the day's total; a purchase whose batch is sold can't be cancelled; an item can't be on a stock count twice.
- [x] Inventory: Cancel transfer for goods on the way. Counter: split cash, and payments undone in the same shift.
- [x] HR: night shift clock-out the next morning; deductions never exceed the wage; people on notice become "left" after their last day.
- [x] Bookings, Tasks, Support, CRM: no invoice for a cancelled appointment; month-end repeats; "own" scope holds on changes; a won deal makes the lead a customer; the next follow-up date stays right.
- [x] Books lock (Finance › Setup): entries up to the chosen day can't be added, changed or cancelled; old invoices can still be paid today. Kept in the database (migration `20261223000000_books_lock`), stories in `booksLock.test.ts`. Finance settings can be saved now (the API refused them before).
- [x] AI: "Hide amounts from AI" now keeps salaries out of answers; a routing config can name only `*_API_KEY` variables and https addresses.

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
- [x] AI use and cost, 21 Dec 2026: Settings › AI has one People list (limit and use), Where credits went, and Get more credits (AHEAD’s clients pay by link; a partner’s client asks the partner). Console: Test on AI › Models (a new model must pass before it is added) and a credits and margin calculator on the plan’s AI step. The paid backup for reading bills is now `gemini-3.5-flash-lite` (OpenRouter dropped `gemini-2.5-flash`); on the live Console, Admin sets it in AI › Models.
- [x] Console AI › Models, 19 Dec 2026: the models list is the shared DataList (search, In use / Not used / Inactive / Problem tabs, filters by what it is for and price, pages, CSV). Add model: pick from the provider's own list (OpenRouter, read without a key) and prices, size and abilities fill in; "What it is for" sets tools, images and voice by itself. Rerank and text-to-speech are not offered (nothing uses them).
- [ ] Later: AI inbox and an MCP server.

**Hardware, company login, WhatsApp** (plan of 19 Dec 2026; decisions taken as suggested: manual mark wins over the machine, order 2 → 1 → 3 → 4)
- [x] Phase 2 Barcode, 20 Dec 2026: label sizes A4 (3 × 8) plus thermal rolls 50 × 25, 38 × 25 and 100 × 50 mm (one label per page, size remembered); Generate next to Barcode on the item form and Generate barcodes / Print labels on selected items (EAN-13 starting with 2, kept for in-store codes); camera scan button (phone or laptop camera, BarcodeDetector or zxing) in POS, the item picker on every bill and stock entry, and the Items and Stock search. Held-up item is read once; show it again for one more.
- [x] Phase 1 backend, 20 Dec 2026: eSSL / ZKTeco ADMS at `/iclock/cdata`, `/iclock/getrequest`, `/iclock/devicecmd` (serial must be added first, rate limited, only user ID and name read; fingerprints, faces, photos, passwords and card numbers never stored); every punch in `hr_punches` (duplicates skipped); first punch = In, last = Out, double press within 5 min = one punch, night shift morning punch closes the night before, late and overtime from the shift; a day marked by HR, leave or self clock-in is never overwritten. Unmatched IDs wait and are linked to an employee; punch file import (YYYY-MM-DD or DD/MM/YYYY). Attendance machine ID on the employee form and profile; Machine tag on Attendance › Daily. Caddy opens plain HTTP on port 80 for `/iclock/*` only (not yet tried on the server). Demo: `npx tsx prisma/demo-devices.ts <tenantId>`.
- [ ] Phase 1 screens: Attendance › Machines and Punches, Add machine, Import punch file (wireframe shown 20 Dec, waiting for approval). Then test with a real eSSL MB20 / MB160.
- [ ] Phase 3 company login and Phase 4 WhatsApp: need a domain, Microsoft Entra keys and Meta keys first.

**Console**
- [ ] Enterprise quote screen.
- [ ] Coupons that repeat on every renewal.
- [ ] IP lock for Console sign-in.

**Finance and HR (found in the 23 Dec check)**
- [x] GST registration or composition changed later leaves old months' purchase credit alone: each bill and expense keeps whether it took credit (`itc_claimed`).
- [x] Leave: unused days of a carry-forward type move to the next year, with a limit (Leave types › Carry at most); leave over New Year is split between the years.
- [x] Salaries, repeating expenses and appointment invoices can't be posted twice when two people press at once.
- [x] Full and final settlement when someone leaves: leave encashment, notice recovery, loan balance, gratuity. HR › Payroll › Settlements; rules in HR › Setup › Leaving. Rules still need a CA's check: 2 working days, 15/26, ₹20 lakh, leave at basic ÷ 26.
- [x] Offer to switch off the login when an employee leaves (on the settlement, after the last day).
- [ ] Settlement counts leave carried over since the person was added to the app; days from before that are typed in. TDS on gratuity and leave is added by hand.

**Purchase batch 2**
- [ ] Supplier advances: money paid before the invoice comes.
- [ ] TDS on purchases (194Q/194C), GSTR-2B match, RFQ and supplier quotes.
- [ ] PO approval, recurring bills, revaluing stock when the bill price differs, and sending a PO by email or WhatsApp (print works).

**Inventory**
- [ ] Quality inspection, kits, rack and bin, manufacturing, and job work.

**CRM**
- [ ] Auto-assign and inbound leads (website form, WhatsApp).
- [x] Convert to customer asks for the missing mobile and state.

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
