# AI plan from "Challenge and its solution to Launch AI ERP"

Written 14 Dec 2026. Every AI point in the doc, what AHEAD already has, and what is left, in build order.
Each phase goes: backend, then wireframes, then Rahul's approval, then screens.

## 1. Every AI point in the doc and where we stand

| # | AI point in the doc | Status | What AHEAD has / what is missing |
|---|---|---|---|
| 1 | AI must not invent numbers; ERP calculates, AI explains (ch. 3) | Done | Ask AHEAD: 10 read-only tools, grounding check, "not verified" mark, sources to open |
| 2 | User can open the records behind an answer | Done | Sources with links on each answer |
| 3 | AI gets the same permissions as the user (ch. 4) | Done | Tools run as the person, with their role scope and RLS |
| 4 | Read / prepare / execute with approval (ch. 10) | Partly | Read only today. "Prepare, you approve" is missing → Phase E |
| 5 | Audit of AI suggestions, approvals and actions (ch. 10) | Missing | → Phase E |
| 6 | Hybrid AI: rules for simple work, AI only where needed (ch. 5) | Done | Reminders use no AI; GST checks in code; smart search has no credits |
| 7 | Cost control: small models, limits, cost per business, AI tiers (ch. 5) | Done | Credits, per-person and role limits, model routing, Console usage per business |
| 8 | Cache repeated answers where safe (ch. 5) | Missing | Low value for live business data; only for forecasts (Phase B) |
| 9 | Customers choose AI tiers, AI add-on (ch. 5, ch. 8) | Partly | Plan levels exist. Credit packs and own key → Phase H |
| 10 | Invoice extraction (ch. 1, feature 2) | Done | Bill capture from photo/PDF with GST checks |
| 11 | PO / quotation extraction, document type detection (feature 2) | Missing | → Phase D |
| 12 | Expense category suggestions (feature 2) | Missing | → Phase D |
| 13 | AI finds duplicate customers / suppliers (ch. 1) | Missing | → Phase D |
| 14 | AI spots unusual transactions (ch. 1, feature 5) | Missing | → Phase D |
| 15 | Natural-language search, "show pending POs this month" (ch. 8) | Done | Ctrl+K "by meaning" and Ask AHEAD |
| 16 | Voice commands (ch. 8) | Done | Mic in Ask AHEAD |
| 17 | AI report generation, business summaries (feature 1) | Partly | Morning summary. Monthly business review → Phase F |
| 18 | Sales, demand, inventory, cash-flow forecasts (feature 3) | Missing | → Phase B |
| 19 | Customer churn prediction (feature 3, topic 2) | Missing | → Phase B (customers who stopped buying) |
| 20 | Lead scoring, follow-up advice, opportunities (feature 4) | Missing | → Phase C |
| 21 | Communication drafts (feature 4) | Done | Writing help on invoices, quotations, tickets |
| 22 | Automated reminders (feature 5) | Done | 9 Auto reminders |
| 23 | Purchase approval help, exception escalation (feature 5) | Missing | → Phase E |
| 24 | Prove AI value against a baseline (ch. 13) | Missing | → Phase F |
| 25 | Monitor accuracy, feedback, speed, cost, failures (ch. 14) | Partly | Logged per call; no report yet → Phase A |
| 26 | Prompt injection checks (ch. 14, OWASP LLM) | Partly | Prompt rule + red-team questions; no check on record text, nothing logged → Phase A |
| 27 | Test set for each AI feature, rerun before release (ch. 14) | Partly | Ask AHEAD only; no bill capture or writing cases, no saved report → Phase A |
| 28 | Several model providers, own orchestration (ch. 10 mistakes) | Done | OpenRouter with Console routing and fallback |
| 29 | Customer health score with AI reasons (topic 2) | Missing | → Phase G (Console) |
| 30 | AI on mobile (priority 8) | Later | With the mobile app |

Count: 13 done, 6 partly, 10 missing, 1 later.

## 2. Phases

### Phase A: AI safety and quality checks (backend; no new client screen)
- A1. Record text can't give orders: text from records (ticket subjects, names, bill pictures) is escaped so it can't close the `<data>` block, and orders hidden in it are noticed.
- A2. Injection noticed and logged: questions and record text with "ignore your rules"-style orders get a flag on the AI call log.
- A3. Prompt leak guard: an answer that repeats the hidden rules is replaced with a plain refusal.
- A4. Quality report per feature: calls, failed %, average and slow (p95) time, cost per call, verified %, thumbs down %, injection flags. `GET /ai/quality` and in the Console's daily report.
- A5. Eval set grows: record-text injection, writing help and bill capture cases; `npm run ai:eval` saves a report and `--gate` fails below the pass mark.

### Phase B: Predictions (math in code, no credits; AI only explains)
- Stock runs out in N days, with a reorder suggestion.
- Sales for the next 30 days from past months.
- Cash in and out for the next 30/60/90 days (dues, bills, recurring expenses).
- Customers who stopped buying (churn list).
- New Ask AHEAD tools and dashboard cards.

### Phase C: CRM intelligence
- Lead score 0–100 with reasons; follow-up desk (who to call today); deal win chance; follow-up drafts.

### Phase D: Document and data intelligence
- Duplicate customers/suppliers (find and merge); unusual transactions; expense category suggestions; read supplier quotations and POs; document type detection.

### Phase E: AI prepares, you approve
- Ask AHEAD prepares drafts (PO for low stock, payment reminder, follow-up task). The person reviews and saves. Nothing runs without approval.
- AI action log: suggested, approved, rejected.

### Phase F: Proof of value
- "What AI saved you" (bills read, minutes saved, money collected after reminders).
- Monthly business review written from checked numbers.

### Phase G: Customer health score (Console)
- 0–100 per business from usage, module adoption, payments and errors, with reasons. It never acts by itself.

### Phase H: Credit packs and own key (was AI phase 7)

## 3. Progress

- [x] Phase A (14 Dec 2026, uncommitted). Built:
  - `backend/src/modules/ai/guard.ts`: spots orders aimed at the AI (English, Hinglish, Hindi), fences record text, stops answers that repeat the hidden rules, and flags the call (`ai_requests.flags`, migration `20261214000000_ai_quality`).
  - Guards used in Ask AHEAD (`assistant@2`), writing help (`write@3`), the morning summary (`digest@2`) and bill capture (a warning check on the bill).
  - `quality.ts`: calls, failed %, average and p95 time, cost per call, verified %, thumbs and flags per feature, plus bill-capture accuracy against saved bills. Sent to the Console in the hourly usage report; `npm run ai:quality` for the AHEAD team.
  - Eval set: record-text injection, writing help and bill capture (re-reads saved bills) added; reports saved in `backend/evals/reports/`; `--gate`.
  - Fixes the live eval found: the reply draft repeated a discount the customer asked for; Ask AHEAD described buttons that do not exist and named the old "Automation" menu; bill capture gave up on one broken JSON reply (now reads once more).
  - Baseline on Apex, 14 Dec: 28 of 28 passed. Tests: `aiSafety.test.ts`.
  - Left for the Phase B wireframes: a quality page in the Console.
  - Not a code bug: voice fails while the OpenRouter balance is under $0.50 (the screen falls back to the browser's speech).
- [x] AI Foundation (14 Dec 2026, uncommitted): the AI engine no longer touches business tables.
  - `backend/src/modules/ai/contract.ts`: the only engine file business modules import (types and pure helpers: tools, search sources, dates, rupees).
  - Each business module owns what AI may use, in its own `ai.ts`: `billing` (4 tools, invoice/quotation facts for writing help), `inventory`, `purchase` (summary tool, supplier/bill lookups for capture, bill totals for the quality report), `finance`, `tasks`, `support`, `bookings` (tools), `catalog` and `crm` (smart-search sources, item lookup).
  - `ai/tools.ts` is only the registry; `ai/search.ts` indexes whatever the modules describe.
  - `npm run ai:check` and `aiBoundary.test.ts` fail when the engine reads a business table, imports a module other than through its `ai.ts`, or a module's `ai.ts` imports engine internals.
  - Checked: 277 tests, smart search on Apex (index + 3 searches), eval 28/28.
  - Rule from here on: a new AI feature adds its reads to the owning module's `ai.ts`, and anything AI saves goes through that module's own service functions.
- [ ] Phase B: skipped for now (Rahul, 14 Dec)
- [ ] Phase B
- [ ] Phase C
- [ ] Phase D
- [ ] Phase E
- [ ] Phase F
- [ ] Phase G
- [ ] Phase H
