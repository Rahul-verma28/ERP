# 02 Design tokens

Source of truth: `frontend/app/globals.css`. Components and pages use the Tailwind utilities that these tokens expose (`bg-success-subtle`, `text-muted-foreground`, `rounded-xl`, `z-popover`). Raw values are not used in ERP pages (checked by `npm run ui:check`).

## Colour

Base roles (existing, shadcn names): `background`, `foreground`, `card`, `popover`, `primary` (+ `-foreground`), `secondary`, `muted` (+ `-foreground`), `accent`, `destructive`, `border`, `input`, `ring`, `sidebar-*`. Light and dark values are in `:root` and `.dark`.

Status roles (added in this pass). Each role has four tokens:

| Utility | Use | Light | Dark |
|---|---|---|---|
| `text-success` | text and icons on a tint | `#047857` | `#34D399` |
| `bg-success-subtle` | pill, card or row tint | `#ECFDF5` | `#022C22` |
| `bg-success-solid` | filled dot, bar, solid button | `#047857` | `#047857` |
| `border-success-border` | outline on a tint | `#A7F3D0` | `#065F46` |

The same four exist for `warning` (amber), `danger` (red and rose), `info` (blue) and `highlight` (violet, for converted or billed states). Use `danger` for status and `destructive` only for the destructive button.

Contrast (computed with the WCAG formula, not estimated):

| Role | Text on tint, light | Text on tint, dark | White text on solid |
|---|---|---|---|
| success | 5.21 | 7.88 | 5.48 |
| warning | 4.84 | 8.97 | 5.02 |
| danger | 5.91 | 5.84 | 6.47 |
| info | 6.16 | 5.78 | 6.70 |
| highlight | 6.48 | 8.25 | 7.10 |

All pass 4.5:1 for body text. The solid tones are the same in both themes, because buttons and badges put white text on them. The first draft used brighter solids (for example `#F59E0B` for warning), which gave 2.15:1 with white text; they were darkened in this pass.

Sign-in brand panel: `brand-panel` and `brand-panel-raised` are fixed in both themes (the panel is dark in light mode too).

Data-viz: the chart components are hand-built SVG. They use the same status roles and `var(--primary)`; no categorical palette token exists yet (follow-up when charts are unified).

Tenant brand: the primary colour is the one token a white-label partner needs to override. The partner portal already does this with `[data-portal="partner"]`. Tenant brand injection was not re-verified in this pass.

## Typography

Type ramp (Tailwind defaults, line-heights from Tailwind): `text-xs` 12, `text-sm` 14, `text-base` 16, `text-lg` 18, `text-xl` 20, `text-2xl` 24, `text-3xl` 30. Arbitrary sizes in ERP pages were moved onto this ramp (`text-[13px]` becomes `text-sm`, and so on). Headings above 30px still exist on a few sign-in and marketing screens.

Numbers: use `tabular-nums` in tables and finance views. Currency is `₹` with Indian grouping through `formatPaise` (`lib/format.ts`), not hand-written.

Family: Inter via `--font-sans`; `--font-display` (Inter Tight) is used on the public site only.

## Spacing

4px grid. Tailwind's unit is 4px, so `p-4` is 16px. Arbitrary spacing in ERP pages (`p-[13px]`, `gap-[10px]`) was rounded to the nearest multiple of 4 (ties go up) by the scale pass. Values above 64px in arbitrary form are not in the ERP scope.

## Radius

Tailwind radius scale, used by name: `rounded-xs` 2, `rounded-sm` 4, `rounded-md` 6, `rounded-lg` 8, `rounded-xl` 12, `rounded-2xl` 16, `rounded-3xl` 24, `rounded-full`. The app's card surface (`.ui-surface`) uses 20px and the base `--radius` is 0.5rem. Arbitrary radius in ERP pages was mapped to the nearest step.

## Elevation

`--shadow-card` (light: soft layered; dark: 1px border only) and `--shadow-card-hover`. Cards use `.ui-surface`; hover lift uses `.ui-lift`. Overlays use the z-scale below, not shadows alone.

## Z-index

| Utility | Value | Used by |
|---|---|---|
| `z-raised` | 1 | a sticky element inside a grid (for example the time-grid now line) |
| `z-popover` | 60 | searchable dropdowns and pickers that open inside dialogs |
| `z-tooltip` | 100 | tooltips and auto-tips (above popovers) |

Dialogs keep the shadcn `z-50` (`components/ui/dialog.tsx`). Use the named levels for anything new, never `z-[n]`.

## Motion

`.ui-rise` (entry, 0.45s) and `.ui-lift` (hover, 0.18s) are in `globals.css`. Both turn off under `prefers-reduced-motion`. Voice bars and typing dots also respect it. Chart entry animations are not built (the charts are static SVG).

## Density

`html[data-density="compact"]` sets the root font to 15px (Settings › Branding). Comfortable is the default.

## Breakpoints

Tailwind defaults: `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536. The sidebar is hidden below `lg` and opens as a drawer. `DataList` switches to cards on phones and lets the person pick Table or Cards on larger screens. The 41 files still using a hand-written `<table>` do not get that behaviour yet (see 05).
