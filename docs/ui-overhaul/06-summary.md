# 06 Summary

What this pass did, the counts before and after, and what it did not finish. All "before" numbers are the same guard counts run on the tree at commit `4819b90` (the start of the pass), and all "after" numbers are the tree at the end of the pass. Reproduce with `node docs/ui-overhaul/tools/compare-baseline.mjs <commit>` and `npm run ui:check` in `frontend/`.

## Counts (ERP scope: `frontend/app` and `frontend/components`, excluding print, marketing, legal and the document-view components)

| Measure | Before | After | Note |
|---|---|---|---|
| Raw Tailwind palette classes | 1,506 | **0** | moved to status roles and shadcn tokens |
| Hex colours in code | 30 | 12 | 8 class-level values mapped; 12 left (brand defaults, chart tints, one preview) |
| Arbitrary text sizes `text-[Npx]` | 332 | **1** | moved to the 12–30 px ramp |
| Arbitrary radius `rounded-[Npx]` | 37 | **0** | moved to the radius scale |
| Arbitrary z-index `z-[n]` | 7 | **0** | moved to `z-raised`, `z-popover`, `z-tooltip` |
| Inline `style={{` | 63 | 63 | not changed in this pass (see 05) |
| Files with a hand-written `<table>` (guard `rawTableFiles`) | 41 | 31 | 10 read-only tables moved to `components/ui/table.tsx`; the rest in 05 |
| Components with no references | 6 removed | 0 | `LoadMore`, `FollowUps`, `CustomerLedger`, `RecordLink`, `CheckLabel`, `SaveBar` |
| Status components | 3 (`Pill`, `StatusBadge`, `ui/badge`) | 3 | `StatusBadge` now renders `Pill` (one colour map). `ui/badge` is still imported in 26 files, some for statuses; merging it is in 05 |

Arbitrary spacing (`p-[13px]` and similar): 47 values moved to the 4px grid; the guard does not count spacing yet.

## Routes and pages

- Routes: **208** (207 app routes plus `/ui-showcase`, which is a 404 in production).
- Pages on the mechanical pass (tokens and scale): **114**. These got the colour, type, radius and z-index codemods. They are not "done" against the full checklist in 04.
- Pages fully migrated to the checklist (archetype template, DataList, all states, responsive, a11y, role check): **0**. This was the bulk of the brief and is not finished.
- Pages still with a hand-written table: 15 (app pages and the customer portal), plus 16 components (see 05).

## What was built

- Tokens: status roles (`success`, `warning`, `danger`, `info`, `highlight`) with subtle, solid, border and text values for light and dark; a z-index scale; `brand-panel` for the sign-in panel. See 02.
- Colour codemod (`tools/tokenize-colors.mjs`), scale codemod (`tools/tokenize-scale.mjs`), class-level hex mapper (`tools/hex-to-tokens.mjs`), dead-code remover and import pruner (`tools/remove-dead.mjs`, `tools/prune-imports.mjs`). The codemods are idempotent; running them again changes nothing.
- Guard: `tools/check-ui.mjs`, run as `npm run ui:check`. Fails if any count goes above `tools/ui-baseline.json`. Use `--files` to see where the counts come from.
- Generated inventory: `01-inventory.md` (every route with archetype, gate, DataList and table use, status from git), `01-role-page-matrix.csv` (every page for all 22 roles, from the backend's effective permissions in `tools/role-matrix.json`), and the component list with whole-word reference counts.
- Showcase: `/ui-showcase` (dev only) with the status colours, type ramp, radius and z-scale, buttons, pills and status words, form controls, cards and alerts, and the empty, no-results and skeleton states.
- Consolidation: `StatusBadge` renders the shared `Pill`; status tones in `lib/tones.ts` read the tokens.

## Verification

- `npx tsc --noEmit`: pass.
- `eslint app components`: 0 errors, 0 warnings.
- `npx next build` (production): pass. The build log is at `tools/build.log`.
- Production server: `/ui-showcase` returns 404; `/login` returns 200.
- Second round (table conversion, after the first commit): `tsc --noEmit` pass; eslint on the changed pages pass; `next build` pass; `npm run ui:check` pass with the new baseline (`rawTableFiles` 31). Dev server: `/login` renders. The converted pages were not opened in the browser, because the dev login needs a seed account and was not looked up; that check is still open.
- Browser (dev server): `/app/m/sales` checked in light and dark (status cards); `/app/settings/data`, `/app/m/purchase/suppliers` and `/ui-showcase` checked in light (no console errors after the restart). On `/ui-showcase` a hydration warning came from a stale dev-server cache and is gone after a restart.
- Contrast, computed: text on tint 4.84–8.97 across roles and themes; white text on solid 5.02–7.10 (solids were darkened from a first draft that gave 2.15:1). See 02.

## Not verified

- axe-core scan of every route (not run).
- Visual sweep of all 208 routes at 360, 768 and 1280 px in light and dark (sample only).
- Role checks after the colour and type changes (the role crawl from earlier in this branch was not repeated).
- Save and submit flows per role.
- Tenant brand colour: contrast with a white-label primary.

## Decisions taken without asking (auto mode)

- The showcase is a dev-only route, not Storybook (Storybook is a new major dependency).
- Verification is scripts and the built-in browser; no Playwright or axe dependency was added.
- The print, document, legal and marketing pages keep their fixed colours on purpose.
- Solid status fills were darkened so white text passes AA (a visible change to solid buttons and badges).
- Arbitrary font sizes were rounded to the nearest step of the ramp (for example 13px to 14px, 15px to 16px), so some small text is one or two pixels larger.

## Commits on `ai-automation` (no co-author lines, per the memory rule)

- `dd04b20` ui-overhaul: stack findings and generated inventory
- `1af29b6` ui(tokens): status roles and a z-index scale; raw palette colours in the ERP app move to those tokens
- `f1ff362` ui(scale): type ramp, radius, spacing and z-index
- `37ebe76` ui(components): remove six unused components; StatusBadge renders Pill
- (this commit) guard, showcase, hex and solid-contrast fixes, docs 02–06

Nothing was merged or deployed. `prod` was not touched.
