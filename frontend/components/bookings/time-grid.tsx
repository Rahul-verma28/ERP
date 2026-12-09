"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { dayOf, isOpen, timeOf, type Appointment } from "@/lib/bookings"

// A day or week grid of hours. Columns are days (week) or people (day). Appointments sit at their
// time; clicking empty space offers a new one at that time and in that column.

const ROW = 48 // px per hour
const TINT: Record<string, string> = {
  blue: "border-info-border bg-info-subtle text-info dark:bg-info-solid/15 ",
  emerald: "border-success-border bg-success-subtle text-success dark:bg-success-solid/15 ",
  violet: "border-highlight-border bg-highlight-subtle text-highlight dark:bg-highlight-solid/15 ",
  amber: "border-warning-border bg-warning-subtle text-warning dark:bg-warning-solid/15 ",
  rose: "border-danger-border bg-danger-subtle text-danger dark:bg-danger-solid/15 ",
  cyan: "border-info-border bg-info-subtle text-info dark:bg-info-solid/15 ",
  slate: "border-input bg-muted text-foreground",
}

export interface GridColumn { key: string; label: string; sub?: string; date: string; staffId?: string; today?: boolean; off?: boolean }

const minutesOf = (iso: string) => { const d = new Date(new Date(iso).getTime() + 330 * 60_000); return d.getUTCHours() * 60 + d.getUTCMinutes() }

export function TimeGrid({ columns, items, startHour = 8, endHour = 21, columnOf, onSlot, onPick }: {
  columns: GridColumn[]
  items: Appointment[]
  startHour?: number
  endHour?: number
  /** Which column an appointment belongs to */
  columnOf: (a: Appointment) => string
  onSlot?: (col: GridColumn, minutes: number) => void
  onPick: (a: Appointment) => void
}) {
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)
  const nowMin = minutesOf(new Date().toISOString())
  return (
    <div className="ui-surface overflow-x-auto">
      <div className="grid min-w-[720px]" style={{ gridTemplateColumns: `56px repeat(${columns.length}, minmax(120px, 1fr))` }}>
        <div className="sticky top-0 z-10 border-b bg-card" />
        {columns.map((c) => (
          <div key={c.key} className={cn("sticky top-0 z-10 border-b border-l bg-card px-2 py-2 text-center", c.today && "bg-primary/5")}>
            <p className={cn("truncate text-sm font-semibold", c.today && "text-primary")}>{c.label}</p>
            {c.sub && <p className="truncate text-[11px] text-muted-foreground">{c.sub}</p>}
          </div>
        ))}
        <div className="relative">
          {hours.map((h) => <div key={h} className="border-b pr-2 text-right text-[11px] text-muted-foreground" style={{ height: ROW }}>{h % 12 || 12}{h < 12 ? " am" : " pm"}</div>)}
        </div>
        {columns.map((c) => {
          const here = items.filter((a) => columnOf(a) === c.key && dayOf(a.startAt) === c.date)
          return (
            <div key={c.key} className={cn("relative border-l", c.off && "bg-[repeating-linear-gradient(45deg,transparent,transparent_6px,rgba(148,163,184,0.12)_6px,rgba(148,163,184,0.12)_12px)]")}>
              {hours.map((h) => (
                <div key={h} className="grid border-b" style={{ height: ROW }}>
                  {[0, 30].map((m) => (
                    <button key={m} type="button" disabled={!onSlot} aria-label={`New at ${h}:${m || "00"}`} onClick={() => onSlot?.(c, h * 60 + m)} className={cn("h-full w-full", onSlot && "hover:bg-primary/5", m === 30 && "border-t border-dashed border-border/60")} />
                  ))}
                </div>
              ))}
              {c.today && nowMin >= startHour * 60 && nowMin <= endHour * 60 && <span className="pointer-events-none absolute right-0 left-0 z-[5] border-t-2 border-danger-border" style={{ top: ((nowMin - startHour * 60) / 60) * ROW }} />}
              {here.map((a) => {
                const s = Math.max(minutesOf(a.startAt), startHour * 60)
                const e = Math.min(dayOf(a.endAt) === c.date ? minutesOf(a.endAt) : 1440, endHour * 60)
                if (e <= startHour * 60 || s >= endHour * 60) return null
                const top = ((s - startHour * 60) / 60) * ROW
                const height = Math.max(((e - s) / 60) * ROW - 2, 20)
                return (
                  <button key={a.id} type="button" onClick={() => onPick(a)} title={`${timeOf(a.startAt)} ${a.title}`}
                    className={cn("absolute right-1 left-1 z-[6] overflow-hidden rounded-lg border-l-4 px-1.5 py-0.5 text-left text-[11px] leading-tight shadow-sm", TINT[a.color] ?? TINT.blue, !isOpen(a.status) && "opacity-60", a.status === "cancelled" && "line-through", a.status === "scheduled" && "border-dashed")}
                    style={{ top, height }}>
                    <span className="block font-semibold">{timeOf(a.startAt)} {a.customerName ?? a.title}</span>
                    {height > 32 && <span className="block truncate opacity-80">{a.item?.name ?? a.title}{a.resource ? ` · ${a.resource.name}` : ""}</span>}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
