# 05 Follow-ups

Things found in the ERP UI and not changed in this pass. Each item says why it was left, and what finishes it. Logic and API issues go here too; none were found in this pass.

## Not finished in the sweep (Phase 5)

1. **Hand-written tables: 30 files still use `<table>`; since 25 Dec 2026 their header rows share the `ui-thead` style** (the guard's `rawTableFiles`; it was 41 at the start of the pass). Ten read-only tables were moved to the shared `Table` primitive in `components/ui/table.tsx` in the last round: purchase detail items, inventory count entry lines, purchase capture lines, journal voucher, CRM reports by owner, catalog stock ledger and location list, employee salary structure, reports summary, leave balances and the attendance month grid. Those keep their own columns, so they are not `DataList`.
   Still hand-written, app pages and the customer portal (15):
   - HR: `/app/m/hr/attendance` (editable marks), `/app/m/hr/payroll/salaries/:id` (editable), `/app/m/hr/recruitment/setup`, `/app/m/hr/setup`
   - Inventory: `/app/m/inventory/import` (editable mapping)
   - POS: `/app/m/pos/shifts/:id` (count inputs)
   - Purchase: `/app/m/purchase/new` (line editor), `/app/m/purchase/reorder` (quantity inputs)
   - Support: `/app/m/support/setup`
   - Settings: `/app/settings/ai`, `/app/settings/data`, `/app/settings/documents`, `/app/settings/notifications`, `/app/settings/security`
   - Customer portal: `/portal/:slug`
   Still hand-written, components (16): `components/account/notifications-section.tsx` and `security-sections.tsx`, `credit-notes.tsx`, `crm/dialogs.tsx`, `dashboard/parts.tsx` (a generic table wrapper that takes raw children) and `dashboard/tabs.tsx` (two tables, one with checkboxes), `finance/books.tsx`, `finance/reports.tsx`, `hr/leave-week.tsx`, `hr/list-editor.tsx`, `pay-supplier.tsx`, `pos/dialogs.tsx`, `purchase-return-form.tsx`, `receive-payment.tsx`, `sales-doc-editor.tsx`, and `sales-doc-view.tsx`.
   Print pages (`app/print/*`) and `thermal-receipt.tsx` are out of scope by decision and are not counted.
   Why left: the editable ones contain inputs and selects per row, so each needs its own check of focus, validation and save; the components are used from several pages. Converting the markup alone is safe, but each file needs a visual check, which was not done for every file (see Phase 6 below).

2. **Inline styles: 49 uses.** Biggest files: `components/dashboard/parts.tsx` (9), `app/app/m/hr/page.tsx` (6), `app/app/settings/documents/page.tsx` (6), `components/bookings/time-grid.tsx` (5), `components/brand-editor.tsx` (3). Most are computed widths (bars, the time-grid position) that need a CSS variable or a utility, not a token. Why left: each one needs a decision about dynamic values.

3. **Remaining hex in code: 12.** Brand defaults (`#2450D8` in `app/app/settings/page.tsx` and `documents/page.tsx`, `sales-doc-view.tsx`), chart tints in `components/dashboard/tabs.tsx`, the setup data step's preview colours, and two `bg-[#…]` in `components/setup/*`. Why left: brand defaults are data, not style; the chart tints need a categorical palette token.

4. **One arbitrary text size:** `text-[32px]` in `components/auth/auth-shell.tsx` (sign-in headline). Left on purpose for now; `text-3xl` is 30px.

5. **Page archetype "other": 32 pages** need a template choice. Most are a list or detail with a custom header.

6. **Switch audit.** Rule: a switch changes the form only, and Save saves it. 28 files use `Switch`; not checked one by one. Example to check first: `app/app/m/automation/page.tsx` (a switch in the rule list).

7. **Modal footers: done 25 Dec 2026.** `DialogFooter` stays in view in every popup, and Cancel is an outline button in all of them.

8. **Full-screen sheets on phones** for modals are not built (the rule in 04 says full screen).

9. **Charts.** No shared chart set, no categorical palette token, no entry animation, no "View as table" toggle, no time-range selector. Charts are hand-built SVG in `components/dashboard/*` and `components/reports/*`. The brief asked for one library; the repo has none, and adding one is a new major dependency, so it needs your approval first.

10. **Duplicates to merge** (kept because pages use each of them):
    - Errors: `ErrorState` and `PageError` (`components/page-states.tsx`).
    - Steppers: `Stepper` (`components/stepper.tsx`), `Steps` (`components/page-parts.tsx`), and the setup wizard (`components/setup/wizard.tsx`).
    - Tabs: merged on 25 Dec 2026 into `TabBar` and `LinkTabs` (`components/ui/blocks.tsx`).
    - Avatars: `components/ui/avatar.tsx` and `Avatar` in `components/page-parts.tsx`.
    - Selects: `components/ui/select.tsx`, `NativeSelect` (`components/form.tsx`, 149 uses), `SearchSelect` (`components/search-select.tsx`), and the creatable selects.
    - Badges: `components/ui/badge.tsx` (shadcn) beside `Pill`.
    - Empty states: `EmptyState` (first use) beside `NoResults` (filters). Keep both, but document one template.
    - Record panels: `SidePanel` and `Dialog` do the same job on different pages.

11. **Brand colour injection** for white-label tenants was not re-verified. The partner portal override (`[data-portal="partner"]`) is in `globals.css`.

12. **Contrast of solid status fills** is now AA with white text (see 02). Light and dark tints were computed; the tenant brand colour was not checked for contrast.

## Not verified in this pass (Phase 6)

- **Build.** See 06 for the result of `next build` and `tsc`.
- **axe-core** on every route. Not run. No new dependency was added. A scan through the built-in browser is the next step.
- **Visual sweep** of all routes at 360, 768 and 1280 px in light and dark. Only a sample was checked (sales list, settings data, purchase suppliers, showcase, in light and dark).
- **Role checks** re-run after the colour and type changes. The earlier role crawl (menus and gates) was not repeated.
- **Storybook** was not added; the showcase at `/ui-showcase` covers the primitives and states, not every pattern.

## Deliberately not changed

- Print and document pages (`app/print/*`), the public website (`app/page.tsx`, `components/marketing/*`), the legal pages, and the customer-facing `sales-doc-view.tsx`, `thermal-receipt.tsx` and `doc-preview.tsx`. They keep their fixed colours on purpose (paper and branding). About 294 raw palette classes remain there.
- The console app (`ERP-console/`) is out of scope.
- `oauth-buttons.tsx` brand marks and `logo-upload.tsx` canvas colours are brand assets.
