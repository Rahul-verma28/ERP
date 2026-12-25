# 03 Components

The catalogue of what the ERP uses for each job, which file owns it, and the rule for using it. Showcase: `/ui-showcase` (dev only; 404 in production) shows every entry below in its variants and states, in light and dark.

Counts are from `01-inventory.md` (uses in JSX outside their own file).

## Page blocks (`components/ui/blocks.tsx`)

Use these on every page; do not draw a title, tab bar, number card or progress bar by hand.

| Component | Use it for | Notes |
|---|---|---|
| `PageTitle` | the title row of a page | title, pills, description, actions on the right. `PageHeader`, `DetailHeader` and the `DataList` header draw it. No small "back" link: the breadcrumb leads back. |
| `TabBar` | tabs inside one page | `flat` when it already sits in a card. |
| `LinkTabs` | tabs that are pages of their own (HR) | Sits above the title, because the title changes with the tab. |
| `StatCard`, `StatCards` | number cards | Always give an `icon` and `color`; the colour is only on the icon. `SummaryCards` and `StatGrid` draw it. |
| `CardHead` | the heading inside a card | `Section` draws it. |
| `Progress` | any bar that fills up | |
| `ViewSwitch` | table or board, list or calendar | |

Boxes: `ui-surface` (20px corners) for a card, plus `ui-surface-sm` (16px) for a small one, plus `ui-lift` when the whole box is a link. Header row of a hand-made table: `ui-thead`, and `ui-thead-bar` when its edges are padded.

## Primitives (`components/ui/*`)

| Component | Use it for | Notes |
|---|---|---|
| `Button` | every action | variants: default, outline, secondary, ghost, destructive, link. Sizes: xs, sm, default, lg, icon, icon-sm, icon-lg. Icon-only buttons need `aria-label` (it becomes the hover tip). |
| `Input`, `Textarea` | free text | Label above, helper under, error replaces helper. |
| `NativeSelect` (`components/form.tsx`) | a short fixed list | 149 uses. The default for choosing one of a few options. |
| `SearchSelect` (`components/search-select.tsx`) | a long list, or one that is searched | Used for customers, items, states, industries. |
| `Checkbox`, `Switch` | on/off | Rule: a switch changes the form only; the Save button saves it (no instant saves on switches). 28 files use `Switch`; not every one has been checked against the rule yet (see 05). |
| `Badge` | small neutral labels such as counts or outline tags | Rule: not for statuses (use `Pill`). 26 files still import it, some for statuses; see 05. |
| `Card` | a grouped block on the surface | `ui-surface` look. |
| `Alert` | a message that must be read before continuing | Not a toast. |
| `Dialog` | a short decision or a small form | `z-50`. |
| `DropdownMenu` | the row menu (⋮) and "more actions" | Destructive item last, separated. |
| `Tooltip` | hover or focus label | `z-tooltip`. |
| `Skeleton` | loading placeholders | Match the final layout size. |
| `Avatar` (`ui/avatar.tsx`) | a person's picture or initials | See duplicates in 05. |

## Status

| Component | Use it for | Notes |
|---|---|---|
| `Pill` (`components/page-parts.tsx`) | every status and category chip | `color` picks the tone: `slate` (neutral), `blue` (info), `emerald` (success), `amber` (warning), `rose` (danger), `violet` (highlight), `cyan`, `orange`. Tones are in `lib/tones.ts` and read the semantic tokens. |
| `StatusBadge` (`components/common.tsx`) | a status word from the API (`accepted`, `overdue`) | Now renders a `Pill`. Maps the word to a tone (`STATUS_TONE`) and the label to words (`STATUS_LABEL`). |

Rule: a status is always text plus colour. Never colour alone (WCAG 1.4.1).

## Lists and tables

| Component | Use it for | Notes |
|---|---|---|
| `DataList` (`components/data-list.tsx`) | every list of records | 77 pages. Search, filters, saved views, columns, CSV export, bulk actions, pages, Table or Cards. |
| `<table>` by hand | (none for new work) | 41 files still do this; see 05. |
| `SummaryCards` (`components/summary-cards.tsx`) | the counts row above a list | Same tints as `Pill`. |
| `TableSkeleton`, `NoResults` (`page-states.tsx`) | loading and "nothing matches the filters" inside a list | |

## Page frame

| Component | Use it for | Notes |
|---|---|---|
| `DetailHeader` (`page-parts.tsx`) | the title block of a record page | Title, pills, subtitle, actions. |
| `Section` (`page-parts.tsx`) | a titled block inside a page | Optional description and action. |
| `Tabs` (`page-parts.tsx`) | sections of one record | Counts on tabs. A second tab implementation exists (see 05). |
| `Steps` (`page-parts.tsx`) | progress through a record's stages | Different from `Stepper`; see 05. |
| `Breadcrumbs` (`components/breadcrumbs.tsx`) | the trail above every page | Built from `lib/nav.ts`. |
| `SaveBar` / `InlineSave` (`save-bar.tsx`) | save changes on a settings page | Shows only when the form is dirty. `SaveBar` was unused and is removed; use `InlineSave`. |

## States

| Component | Use it for |
|---|---|
| `EmptyState` (`common.tsx`) | first use: nothing exists yet. One clear action. |
| `NoResults` (`page-states.tsx`) | filters or search matched nothing. Offers "Clear filters". |
| `ErrorState` (`page-states.tsx`) | a request failed inside a section. Retry. A 403 shows `NoAccess`. |
| `PageError` (`page-states.tsx`) | a request failed for the whole page. Duplicates `ErrorState` (see 05). |
| `PageLoading` (`page-states.tsx`) | a whole page is loading. Prefer a skeleton inside the layout. |
| `NoAccess`, `NoAccessPage` (`page-states.tsx`) | the person cannot open this page. Names the permission. |
| `LockedPage`, `ModuleLocked` (`page-states.tsx`) | the module is not in the plan. Shows the upgrade path when allowed. |
| `ViewOnlyTag`, `ReadOnlyBanner` (`page-states.tsx`) | the page is view only for this role. The eye tag says "View only" (never "Read-only"). |

## Dialogs and panels

`DialogContent` scrolls by itself (never add `max-h` or `overflow` to it). `DialogTitle` and `DialogFooter` stay in view, so the footer must be a direct child of the form: put a two-column layout in a `<div className="grid gap-4 sm:grid-cols-2">` inside the form, not on it. Cancel is `variant="outline"`.

| Component | Use it for |
|---|---|
| `ConfirmDialog` (`common.tsx`) | every destructive confirm. Names the object, for example "Delete invoice INV-0042?". Optional reason field. |
| `SidePanel` (`side-panel.tsx`) | a record opened beside the list (7 uses). |
| `RecordView` (`record-view.tsx`) | read-only details of one record in a dialog. |
| `ManageDialog` (`creatable-select.tsx`) | add, rename and remove items of a small master (for example units). |

## Forms

| Component | Use it for | Notes |
|---|---|---|
| `Field` (`components/form.tsx`) | a labelled field with helper and error | |
| `FormError` (`form.tsx`) | a form-level error line | |
| `NumberStepper` | small whole or decimal counts (qty, days) | |
| `MoneyInput` (`common.tsx`) | an amount in rupees | Stores paise. |
| `Stepper` (`stepper.tsx`) | a multi-step flow with a step list | Used by the setup wizard. |
| `SettingRow`, `SettingsCard`, `SectionHead`, `Segmented` (`settings-parts.tsx`) | the Settings pages | One card per topic. |

## Charts

Hand-built SVG in `components/dashboard/*` and `components/reports/*`. There is no chart library. Colours come from the status roles and `--primary`. Entry animation and a "View as table" toggle are not built (follow-up).

## Do and don't

- Do use `Pill` for status. Don't draw a status with a `span` and a colour class.
- Do use `DataList` for a list. Don't write a new `<table>`.
- Do use one `Button` per action, with the primary action on the right. Don't style a link as a button.
- Do give every icon-only button a label. Don't use an icon with no name.
- Do use `NativeSelect` for short lists. Don't add a new select style.
- Do use the status roles (`text-success`, `bg-danger-subtle`). Don't use `text-green-600` or hex.
- Do use `ConfirmDialog` for delete. Don't use `window.confirm`.
- Do use the z-scale. Don't write `z-[n]`.
