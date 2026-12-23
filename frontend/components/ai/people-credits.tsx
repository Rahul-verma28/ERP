"use client"

import * as React from "react"
import { Search, Users } from "lucide-react"
import { personLimit } from "@contracts/ai"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Meter } from "@/components/ai/meter"
import { ErrorState } from "@/components/page-states"
import { Avatar } from "@/components/page-parts"
import { SettingRow, SettingsCard } from "@/components/settings-parts"
import type { ApiError } from "@/lib/api"
import type { AiMonthUse, AiPerson, QuotaRule } from "@/lib/ai"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

// Settings › AI › People: one place for how much each person may use and how much they have used.
// An empty limit means "same as everyone" (or the role's limit). Owner and admins have no limit
// unless one is typed for them. The page's Save sends it; nothing is saved while typing.

const SHOWN = 8

export function PeopleCredits({ use, error, onRetry, rules, setRules, sharePct, setSharePct, shareError, allowance, editable, children }: {
  use: AiMonthUse | null
  error: ApiError | null
  onRetry: () => void
  rules: QuotaRule[]
  setRules: (rules: QuotaRule[]) => void
  sharePct: number
  setSharePct: (pct: number) => void
  shareError?: string
  allowance: number
  editable: boolean
  /** Limits for a whole role, under the list */
  children?: React.ReactNode
}) {
  const [q, setQ] = React.useState("")
  const [all, setAll] = React.useState(false)
  const people = use?.people ?? []
  const found = people.filter((p) => `${p.name} ${p.role.name}`.toLowerCase().includes(q.trim().toLowerCase()))
  const shown = all || q ? found : found.slice(0, SHOWN)
  const own = (p: AiPerson) => rules.find((r) => r.userId === p.userId)?.monthlyCap ?? null
  const setOwn = (p: AiPerson, cap: number | null) => {
    const at = rules.findIndex((r) => r.userId === p.userId)
    if (cap === null) return setRules(rules.filter((_, i) => i !== at))
    if (at < 0) return setRules([...rules, { roleId: null, userId: p.userId, perPerson: false, monthlyCap: cap }])
    setRules(rules.map((r, i) => (i === at ? { ...r, monthlyCap: cap } : r)))
  }
  const share = Math.floor((allowance * sharePct) / 100)
  const notes = [
    "Leave a limit empty to give the same as everyone.",
    use?.automations ? `Work AI does on its own: ${formatNumber(use.automations)}.` : "",
    use?.left ? `People who left: ${formatNumber(use.left)}.` : "",
  ].filter(Boolean)

  return (
    <SettingsCard id="people" icon={Users} title="People" description="How much each person can use in a month, and how much they have used. Only counts are kept, never what was asked.">
      <SettingRow title="Each person, up to" description={`That is ${formatNumber(share)} credits a month. Owner and admins have no limit.`} error={shareError} htmlFor="person-cap">
        <Input id="person-cap" inputMode="numeric" className="w-20 text-right tabular-nums" value={String(sharePct)} onChange={(e) => setSharePct(Number(e.target.value.replace(/\D/g, "").slice(0, 3) || 0))} disabled={!editable} aria-invalid={!!shareError || undefined} />
        <span className="text-sm text-muted-foreground">%</span>
      </SettingRow>

      {!use ? (
        error ? <ErrorState error={error} onRetry={onRetry} /> : <Skeleton className="mt-3 h-40 rounded-xl" />
      ) : (
        <div className="mt-3 grid gap-3">
          {people.length > SHOWN && (
            <div className="relative sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a name or role" aria-label="Search people" className="pl-9" />
            </div>
          )}
          <div className="overflow-hidden rounded-xl border">
            <div className="hidden grid-cols-[minmax(0,1.2fr)_9rem_minmax(0,1fr)] gap-6 bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid" aria-hidden>
              <span>Person</span>
              <span className="text-right">Limit a month</span>
              <span>Used this month</span>
            </div>
            {shown.length === 0 && <p className="px-4 py-6 text-center text-xs text-muted-foreground">Nobody matches “{q.trim()}”.</p>}
            <ul>
              {shown.map((p) => (
                <PersonRow key={p.userId} person={p} own={own(p)} roleCap={rules.find((r) => r.roleId === p.role.id && r.perPerson)?.monthlyCap ?? null} allowance={allowance} sharePct={sharePct} editable={editable} onLimit={(cap) => setOwn(p, cap)} />
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{notes.join(" ")}</span>
            {!q && people.length > SHOWN && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${formatNumber(people.length)}`}</Button>
            )}
          </div>
        </div>
      )}
      {children}
    </SettingsCard>
  )
}

function PersonRow({ person: p, own, roleCap, allowance, sharePct, editable, onLimit }: { person: AiPerson; own: number | null; roleCap: number | null; allowance: number; sharePct: number; editable: boolean; onLimit: (cap: number | null) => void }) {
  const usual = personLimit({ role: roleCap, manager: p.manager }, allowance, sharePct)
  const limit = own ?? usual
  const pct = limit === null ? (allowance > 0 ? (p.used / allowance) * 100 : 0) : limit > 0 ? (p.used / limit) * 100 : 100
  const full = limit !== null && pct >= 100
  const near = limit !== null && !full && pct >= 80
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-x-4 gap-y-2.5 border-t px-4 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1.2fr)_9rem_minmax(0,1fr)] sm:gap-x-6 sm:first:border-t">
      <span className="flex min-w-0 items-center gap-3">
        <Avatar name={p.name} className="hidden sm:grid" />
        <span className="min-w-0">
          <span className="block truncate font-medium" title={p.name}>{p.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{p.role.name}</span>
        </span>
      </span>
      <Input
        inputMode="numeric"
        aria-label={`Limit a month for ${p.name}`}
        className="text-right tabular-nums"
        value={own === null ? "" : String(own)}
        placeholder={usual === null ? "No limit" : formatNumber(usual)}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, 7)
          onLimit(v === "" ? null : Number(v))
        }}
        disabled={!editable}
      />
      <span className="col-span-2 grid gap-1.5 sm:col-span-1">
        <span className="flex items-baseline justify-between gap-2 text-xs">
          <span className="tabular-nums">
            <span className="text-sm font-medium">{formatNumber(p.used)}</span>
            {limit !== null && <span className="text-muted-foreground"> of {formatNumber(limit)}</span>}
          </span>
          <span className={cn("text-muted-foreground tabular-nums", full && "font-medium text-destructive", near && "font-medium text-warning")}>
            {limit === null ? "No limit" : limit === 0 ? "Can’t use AI" : full ? "Limit reached" : `${Math.floor(pct)}%`}
          </span>
        </span>
        <Meter pct={pct} plain={limit === null} label={`Credits used by ${p.name}`} />
      </span>
    </li>
  )
}
