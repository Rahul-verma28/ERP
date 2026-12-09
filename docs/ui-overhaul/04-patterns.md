# 04 Patterns

How a page is built, what role-based UI does, the words we use, and the states every data view needs.

## Archetypes (every page maps to one)

Counts from `01-inventory.md` (207 routes plus the dev-only showcase).

| Archetype | Pages | Template |
|---|---|---|
| list | 70 | Page title and actions → `DataList` (search, filters, pages, Table or Cards) |
| detail | 37 | `DetailHeader` (title, status pill, actions) → `Section`s or `Tabs` |
| form | 12 | Sectioned form with `Field`s → `InlineSave` / Save bar; the same page for new and edit |
| settings | 33 | `SettingsCard`s, one per topic; one save convention (Save only when dirty) |
| document | 8 | Print route under `app/print`, A4 layout, tenant branding. Out of the colour and type sweep on purpose |
| wizard | 2 | `Stepper`, Back and Next, progress kept while the person moves |
| dashboard | 2 | `DashboardTabs`: KPI row, then charts, then recent tables |
| auth | 6 | Split layout (`components/auth/auth-shell.tsx`), one field focus, errors under the field |
| other | 30 | Classify on the next pass; most are list or detail with a custom header |

## Role-based UI: the visibility rule

Decided here and applied everywhere:

1. **Hide** an action or menu item when the role can never have it (its permission is not in the role's grants).
2. **Disable with a tooltip** when the action depends on state (wrong status, pending approval, plan limit). The tooltip says why.
3. A page the role cannot open shows `NoAccessPage` (names the permission). A direct URL never shows a blank page.
4. A menu entry appears only if the role can open its page (`lib/nav.ts` `SubNav.permission`, filtered in `app-shell.tsx`).
5. Read-only fields for a role show as read-only text, not as disabled inputs.

Verified by the role crawl earlier in this branch (menus and page gates match for all 22 roles). A re-crawl after this pass was not run.

## Words

Proposed glossary. The code has not been swept to every word yet; new work follows it, and the sweep is in 05.

| Say | Not | Why |
|---|---|---|
| Make inactive | Deactivate, Disable | one word for the action, everywhere |
| Active / Inactive | Enabled / Disabled (for records) | status words are standard |
| View only (eye tag) | Read-only | the user's rule |
| New … | Add … (for a new record) | one verb for create. "Add" stays for adding a line to a list |
| Save changes | Update, Submit | one save verb |
| Delete … (with the name) | Remove (for records) | a confirm names the object |
| Couldn't load this | Error occurred | say what failed, then offer retry |

Sentence case for every label and heading. Numbers: `₹` and Indian grouping through `formatPaise`. Dates through `formatDate`.

## States every data view has

- **Loading**: skeleton in the final layout. No full-page spinner for a section.
- **Empty (first use)**: `EmptyState` with one action.
- **No results**: `NoResults` with Clear filters.
- **Error**: `ErrorState` with Retry. A 403 becomes `NoAccess`.
- **Success**: a toast after create, update or delete (`sonner`).
- **Long data**: names truncate with a tooltip; very long lists page or virtualise (`DataList` pages).

## Forms

- Labels above fields. Helper text under. An error replaces the helper line.
- Required fields are marked. The form footer (Cancel and Save) sits at the end, sticky on phones.
- Save is enabled only when the form is dirty; leaving with unsaved changes asks first (`useUnsavedChanges`).
- Money is stored in paise and shown in rupees (`MoneyInput`).
- Input masks for phone and GSTIN are the target; they are not verified across the ERP forms in this pass.

## Settings pages

One convention: a page of sectioned cards. Each card has its own state. Save only when dirty. No Configuration Center, no per-business theme picker (the user's decisions in the memory notes).

## Accessibility baseline

- One `h1` per page; headings in order.
- Every input has a label; errors are linked to the field.
- Icon-only buttons have `aria-label`.
- Status is text plus colour.
- Focus ring is visible (`outline-ring/50` in the base layer).
- `prefers-reduced-motion` turns off the entry and hover motion.

axe-core scan of every route was not run in this pass (see 06).

## Responsive

- Sidebar is a drawer below `lg`.
- Tables become cards on phones (`DataList`). Hand-written tables scroll horizontally inside their container (follow-up).
- Forms are one column on phones; the footer is sticky.
- Modals are dialogs; full-screen sheets on phones are not built yet (follow-up).
