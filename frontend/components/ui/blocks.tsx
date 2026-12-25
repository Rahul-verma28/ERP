"use client"

import * as React from "react"
import Link from "next/link"
import { tone } from "@/lib/tones"
import { cn } from "@/lib/utils"

// The one look for the parts every page is made of: page title, tabs, number cards, card headings,
// progress bars and the view switch. Pages, lists, the dashboard and settings all draw these, so a
// change here changes the whole app. It imports no page code, so anything may use it.

/** The title row of a page: title with its pills, a line under it, and the actions on the right */
export function PageTitle({ title, pills, description, actions, lead, extra, as: Tag = "h1", className }: {
  title: React.ReactNode
  pills?: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  /** Picture, initials or icon before the title */
  lead?: React.ReactNode
  /** Labels or anything else under the description */
  extra?: React.ReactNode
  /** h2 when the page above already has a title */
  as?: "h1" | "h2"
  className?: string
}) {
  return (
    <header className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-3", className)}>
      <div className="flex min-w-0 items-center gap-3.5">
        {lead}
        <div className="min-w-0">
          <Tag className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-1 leading-tight font-bold tracking-tight", Tag === "h1" ? "text-2xl" : "text-xl")}>{title}{pills}</Tag>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          {extra && <div className="mt-1.5">{extra}</div>}
        </div>
      </div>
      {/* The ⋮ menu beside other buttons is a button of the same height */}
      {actions && <div className="flex flex-wrap items-center gap-2 [&>[data-more]]:size-10 [&>[data-more]]:border-input [&>[data-more]]:bg-card">{actions}</div>}
    </header>
  )
}

export interface TabItem<K extends string> { key: K; label: React.ReactNode; count?: number | null; hidden?: boolean; end?: React.ReactNode }

const tabBarClass = "relative flex w-fit max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] print:hidden"
const tabClass = (on: boolean) => cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
  on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")

/** The same bar, where each tab is a page of its own (Daily, Monthly register, Shifts) */
export function LinkTabs({ tabs, className }: { tabs: readonly { href: string; label: string; active: boolean; count?: number }[]; className?: string }) {
  const bar = React.useRef<HTMLElement>(null)
  const active = tabs.find((t) => t.active)?.href
  React.useEffect(() => {
    const el = bar.current
    const on = el?.querySelector<HTMLElement>('[aria-current="page"]')
    if (el && on && on.offsetLeft + on.offsetWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - 16
  }, [active])
  return (
    <nav ref={bar} aria-label="Pages" className={cn(tabBarClass, "ui-surface ui-surface-sm p-1", className)}>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.active ? "page" : undefined} className={tabClass(t.active)}>
          {t.label}
          {!!t.count && <span className={cn("rounded-full px-1.5 py-px text-xs tabular-nums", t.active ? "bg-primary-foreground/20" : "bg-warning-subtle text-warning")}>{t.count}</span>}
        </Link>
      ))}
    </nav>
  )
}

/** Tabs, the same everywhere. `flat` is for tabs that already sit inside a card. Arrow keys move between them. */
export function TabBar<K extends string>({ tabs, value, onChange, label, flat, className }: { tabs: readonly TabItem<K>[]; value: K; onChange: (k: K) => void; label?: string; flat?: boolean; className?: string }) {
  const shown = tabs.filter((t) => !t.hidden)
  const bar = React.useRef<HTMLDivElement>(null)
  // On a phone the bar scrolls sideways: keep the open tab in sight, without moving the page
  React.useEffect(() => {
    const el = bar.current
    const on = el?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!el || !on) return
    if (on.offsetLeft < el.scrollLeft || on.offsetLeft + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = on.offsetLeft - 16
  }, [value])
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0
    if (!step || !shown.length) return
    e.preventDefault()
    const i = (shown.findIndex((t) => t.key === value) + step + shown.length) % shown.length
    onChange(shown[i].key)
    bar.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus()
  }
  // When nothing in the bar is chosen, the first tab still takes the keyboard
  const focusKey = shown.some((t) => t.key === value) ? value : shown[0]?.key
  return (
    <div ref={bar} role="tablist" aria-label={label} onKeyDown={onKeyDown}
      className={cn(tabBarClass, !flat && "ui-surface ui-surface-sm p-1", className)}>
      {shown.map((t) => {
        const on = t.key === value
        return (
          <button key={t.key} type="button" role="tab" aria-selected={on} tabIndex={t.key === focusKey ? 0 : -1} onClick={() => onChange(t.key)}
            className={tabClass(on)}>
            {t.label}
            {t.count !== undefined && t.count !== null && (
              <span className={cn("rounded-full px-1.5 py-px text-xs tabular-nums", on ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground")}>{t.count.toLocaleString("en-IN")}</span>
            )}
            {t.end}
          </button>
        )
      })}
    </div>
  )
}

export interface StatItem { label: string; value: React.ReactNode; hint?: React.ReactNode; accent?: string; href?: string; color?: string; icon?: React.ElementType }

/** One number: what it is, how much, and a line about it. The colour is only on the icon, so the number reads first. */
export function StatCard({ label, value, hint, accent, href, color, icon: Icon }: StatItem) {
  const t = tone(color ?? "blue")
  const body = (
    <>
      <div className={cn("flex items-center justify-between gap-2", Icon && "min-h-8")}>
        <p className="flex min-w-0 items-center gap-2 text-sm leading-tight font-medium text-muted-foreground">
          {!Icon && color && <span className={cn("size-2 shrink-0 rounded-full", t.dot)} aria-hidden />}
          {label}
        </p>
        {Icon && <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", t.pill)}><Icon className="size-4" aria-hidden /></span>}
      </div>
      <p className={cn("text-xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] tabular-nums sm:text-2xl", accent)}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </>
  )
  const cls = "ui-surface grid content-start gap-1.5 p-4"
  return href ? <Link href={href} className={cn(cls, "ui-lift outline-none focus-visible:ring-2 focus-visible:ring-ring")}>{body}</Link> : <div className={cls}>{body}</div>
}

const STAT_COLS: Record<number, string> = { 1: "", 2: "", 3: "sm:grid-cols-3", 4: "lg:grid-cols-4", 5: "md:grid-cols-3 xl:grid-cols-5", 6: "md:grid-cols-3 2xl:grid-cols-6" }

/** A row of number cards. On a phone they go two by two, and an odd last one takes the full width. */
export function StatCards({ items, className }: { items: readonly (StatItem | false | null | undefined)[]; className?: string }) {
  const list = items.filter(Boolean) as StatItem[]
  return (
    <div className={cn("grid grid-cols-2 gap-3.5", STAT_COLS[list.length] ?? "lg:grid-cols-4", list.length !== 1 && "max-sm:[&>:last-child:nth-child(odd)]:col-span-2", className)}>
      {list.map((s) => <StatCard key={s.label} {...s} />)}
    </div>
  )
}

/** The heading inside a card: icon, title, a line under it, and what can be done on the right */
export function CardHead({ icon: Icon, title, description, right, className }: { icon?: React.ElementType; title?: React.ReactNode; description?: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2", className)}>
      <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
        {Icon && <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="size-4" aria-hidden /></span>}
        <div className="min-w-0">
          {title && <h2 className="text-base leading-snug font-semibold">{title}</h2>}
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
      </div>
      {right}
    </div>
  )
}

const BAR: Record<string, string> = { primary: "bg-primary", emerald: "bg-success-solid", amber: "bg-warning-solid", rose: "bg-danger-solid", slate: "bg-muted-foreground/50" }

/** How far along something is, 0 to 100 */
export function Progress({ value, color = "primary", label, className }: { value: number; color?: string; label?: string; className?: string }) {
  const at = Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0
  return (
    <span role="progressbar" aria-label={label ?? "Progress"} aria-valuenow={at} aria-valuemin={0} aria-valuemax={100} className={cn("block h-2 w-full overflow-hidden rounded-full bg-muted", className)}>
      <span className={cn("block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", BAR[color] ?? BAR.primary)} style={{ width: `${at}%` }} />
    </span>
  )
}

/** Table or board, list or calendar: icons that change how the same records are shown */
export function ViewSwitch<K extends string>({ options, value, onChange, label = "Show as", className }: { options: readonly { key: K; label: string; icon: React.ElementType }[]; value: K; onChange: (k: K) => void; label?: string; className?: string }) {
  return (
    <div className={cn("flex h-10 items-center rounded-xl border border-input bg-card p-0.5", className)} role="radiogroup" aria-label={label}>
      {options.map(({ key, label: l, icon: Icon }) => (
        <button key={key} type="button" role="radio" aria-checked={value === key} aria-label={l} title={l} onClick={() => onChange(key)}
          className={cn("grid size-8.5 place-items-center rounded-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4", value === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
          <Icon aria-hidden />
        </button>
      ))}
    </div>
  )
}
