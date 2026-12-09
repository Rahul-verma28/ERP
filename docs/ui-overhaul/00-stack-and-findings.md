# 00 Stack and findings

Scope: the ERP app in `frontend/` (Next app router). The console (`ERP-console/`) and the public website (`app/page.tsx`, `components/marketing/`) are not touched by this pass. Counts below come from `tools/inventory.mjs` and the greps listed in each finding, not from memory.

## Stack

| Concern | What the repo uses |
|---|---|
| Framework | Next 16 (app router, `frontend/app`), React 19.3, TypeScript |
| Styling | Tailwind v4 (`@tailwindcss/postcss`), theme in `app/globals.css` via `@theme inline`, no `tailwind.config` |
| Tokens | CSS variables in `:root` and `.dark` in `app/globals.css` (shadcn-style names: `--primary`, `--muted`, `--border`, `--sidebar-*`), plus `--shadow-card*`, `--radius` |
| Primitives | shadcn-style `components/ui/*` on `@base-ui/react` (Button, Dialog, DropdownMenu, Select, Tabs, Tooltip, Switch, Checkbox), `class-variance-authority` |
| Icons | `lucide-react` only |
| Toasts | `sonner` |
| Theme | `next-themes`; light, dark and system; per-tenant brand via `components/workspace-branding.tsx` and `lib/brand` |
| Tables | Custom `DataList` in `components/data-list.tsx` (search, filters, bulk actions, pages). Some pages still use raw `<table>` |
| Forms | No form library. Hand-rolled state, `components/form.tsx` (`NativeSelect`, field helpers), `components/save-bar.tsx` |
| Dropdowns | `components/search-select.tsx` (SearchSelect, StateSelect, IndustrySelect), `components/creatable-select.tsx`, `components/ui/select.tsx`, `NativeSelect` |
| Charts | No chart library. Hand-built SVG in 4 files (`components/dashboard/*`, reports). Nothing to unify yet |
| Data layer | `lib/api.ts` (`useApi`, `useSharedApi`, `ApiError`), `lib/auth.tsx` (`useAuth().can(perm)`, `me.tenant.defaults`) |
| Permissions | Backend `contracts/roles.ts` (22 roles) and `contracts/permissions.ts`. Frontend gates: `NoAccessPage permission=`, `can("...")`, `lib/nav.ts` `SubNav.permission` |
| Tests and checks | `npm run typecheck`, `npm run lint` (eslint 9, next config), backend vitest |

## Route and component totals

From `01-inventory.md`: **207 routes, 241 modal/drawer openings, 330 exported components, 22 roles.** Archetypes: 70 list, 37 detail, 33 settings, 30 "other" (no clear archetype yet), 12 form, 8 document, 6 auth, 5 dashboard-like, 2 wizard, 2 dashboard, 2 static.

## Systemic findings (top 15)

Numbers are counts of matches across `frontend/app` and `frontend/components` unless a file is named.

1. **Raw Tailwind palette colours instead of tokens: 1,796 uses in 162 files.** Example: `components/sales-doc-pages.tsx` uses `bg-red-950 dark:text-red-200`, `bg-amber-950`, `bg-emerald-500`. Meaning (success, warning, danger) is not tied to a semantic token, so dark mode and tenant brand are not guaranteed.
2. **Arbitrary font sizes: 432 `text-[Npx]` classes.** Most common: `text-[11px]` (mockups, marketing), `text-[13px]` in `components/role-form.tsx` and `app/app/settings/security/page.tsx`, `text-[15px]` in `app/app/settings/data/page.tsx`. There is no fixed type ramp in use.
3. **Arbitrary spacing and radius: 48 `p/m/gap-[Npx]` and 46 `rounded-[...]`.** Off the 4px grid and off the radius scale.
4. **Hex colours in JSX: 64 occurrences in 17 files.** Example: `#2450D8` (brand), `#1F7A4D` (valid state, also in `globals.css`), `#C2410C`, `#8A5A00`.
5. **Ad-hoc z-index: `z-[100]` in `components/ui/tooltip.tsx` and `components/ui/auto-tips.tsx`, `z-[60]` in `components/search-select.tsx` and `components/pickers.tsx`.** No shared overlay scale.
6. **Inline styles: 78 `style={{` in 41 files.** Example: `app/app/m/hr/payroll/page.tsx`, `app/app/m/finance/page.tsx`.
7. **Two status components plus a third badge.** `Pill` in `components/page-parts.tsx` (82 files), `StatusBadge` in `components/common.tsx` (4 files), `components/ui/badge.tsx` (shadcn). Same job, different colour mapping.
8. **Two error components.** `ErrorState` and `PageError` in `components/page-states.tsx`, with overlapping props and different copy.
9. **Two empty-state paths.** `EmptyState` in `components/common.tsx` (96 uses) and the `NoResults` and first-use patterns in `page-states.tsx`. The file comment says first use stays `EmptyState`; no single template covers both.
10. **Tables: 86 files use `DataList`, but 29 pages still hand-write `<table>` (27 of them with no `DataList`).** Each raw table has its own sorting, empty and loading handling.
11. **Three steppers.** `components/stepper.tsx` (`Stepper`), `Steps` in `components/page-parts.tsx`, and `components/setup/wizard.tsx`. Same concept, different markup.
12. **Three tab implementations.** `components/ui/tabs.tsx`, `Tabs` in `components/page-parts.tsx`, and dashboard tab bars in `components/dashboard/tabs.tsx`.
13. **Two avatars.** `components/ui/avatar.tsx` and `Avatar` in `components/page-parts.tsx`.
14. **Three select families.** `components/ui/select.tsx`, `NativeSelect` in `components/form.tsx` (149 uses), and `SearchSelect` in `components/search-select.tsx`. Pages choose by habit, not by rule.
15. **Dead exports.** A first count (JSX uses only) said 32 components were unused. A whole-word reference count showed most were used through config objects or as functions, so that count was wrong. Six really had no references and were removed: `LoadMore`, `FollowUps`, `CustomerLedger`, `RecordLink`, `CheckLabel`, `SaveBar`. After the whole-word count, no exported component is unreferenced.

Also noted, not counted: many modals are hand-written `DialogContent` (66 files) with their own footers, so the footer pattern drifts. `SidePanel` (7 files) and `Dialog` are used for the same job on different pages.

## What the audit did not cover

- Visual check of all 207 routes at 360, 768, 1280 px in light and dark (Phase 6.3) is not done in this pass.
- axe-core scan of every route is not done. No new dependency was added for it.
- Per-role functional tests of save and submit flows are not done (see the earlier role crawl in the git history).

## Decisions taken without asking (auto mode, per the brief)

- The showcase is an internal route `/ui-showcase` (dev only). Storybook is a new major dependency and was not added.
- Accessibility and screenshot verification are scripted with the built-in browser, not with a new Playwright dependency.
- Public website and marketing pages are out of scope for the ERP sweep.
- Colour tokens are added as semantic roles (`success`, `warning`, `info`) that map to the current palette, so the first pass keeps the same look and only moves the values into tokens.
