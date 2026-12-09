"use client"

import Link from "next/link"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

// A row of tinted summary cards over a list: a number, what it is, and its share of the total.

const TINT: Record<string, string> = {
  blue: "from-info-subtle to-info-subtle/60 border-info-border text-info dark:from-info-solid/10 dark:to-info-solid/5 dark:border-info-border/25 ",
  emerald: "from-success-subtle to-success-subtle/60 border-success-border text-success dark:from-success-solid/10 dark:to-success-solid/5 dark:border-success-border/25 ",
  violet: "from-highlight-subtle to-highlight-subtle/60 border-highlight-border text-highlight dark:from-highlight-solid/10 dark:to-highlight-solid/5 dark:border-highlight-border/25 ",
  rose: "from-danger-subtle to-danger-subtle/60 border-danger-border text-danger dark:from-danger-solid/10 dark:to-danger-solid/5 dark:border-danger-border/25 ",
  amber: "from-warning-subtle to-warning-subtle/60 border-warning-border text-warning dark:from-warning-solid/10 dark:to-warning-solid/5 dark:border-warning-border/25 ",
  slate: "from-muted to-muted/60 border-border text-foreground",
}

export interface SummaryCard { label: string; value: number | string; hint?: string; color: keyof typeof TINT | string; icon: LucideIcon; href?: string }

export function SummaryCards({ items, className }: { items: SummaryCard[]; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5", items.length === 4 && "xl:grid-cols-4", className)}>
      {items.map((c) => {
        const body = (
          <>
            <div className="flex items-start justify-between gap-2"><p className="text-xs font-medium">{c.label}</p><c.icon className="size-5 opacity-80" aria-hidden /></div>
            <p className="text-2xl font-bold tabular-nums text-foreground">{c.value}</p>
            {c.hint && <p className="text-[11px] opacity-80">{c.hint}</p>}
          </>
        )
        const cls = cn("grid gap-1 rounded-2xl border bg-gradient-to-br p-4 transition-shadow", TINT[c.color] ?? TINT.slate, c.href && "hover:shadow-md")
        return c.href ? <Link key={c.label} href={c.href} className={cls}>{body}</Link> : <div key={c.label} className={cls}>{body}</div>
      })}
    </div>
  )
}

/** "40% of total" */
export const share = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}% of total` : "—")
