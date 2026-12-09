"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { BellRing, CalendarClock, CircleCheck, Clock, History, IndianRupee, ListChecks, Package, Users } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { PageHeader } from "@/components/app-shell"
import { ErrorState, ModuleLocked, NoAccess, TableSkeleton } from "@/components/page-states"
import { ReminderPanel } from "@/components/automation/reminder-panel"
import { type ReminderRow, type RemindersResponse } from "@/lib/automation"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDate, formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"

// Auto reminders: ready-made reminders, each with an on/off switch and a few settings. The rule
// builder is gone from the app; every reminder here is one rule behind the scenes.

export const REMINDER_ICON = { money: IndianRupee, clock: Clock, thanks: CircleCheck, list: ListChecks, box: Package, calendar: CalendarClock, user: Users, bell: BellRing }
const GROUP_TEXT: Record<string, string> = {
  Money: "Get paid on time without calling every customer",
  Stock: "Know before you run out",
  Customers: "Keep customers and leads looked after",
  Support: "Never miss an urgent complaint",
}

export default function AutoRemindersPage() {
  const { can, me } = useAuth()
  const list = useApi<RemindersResponse>(can("automation.rule.view") ? "/automation/reminders" : null)
  const [open, setOpen] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)
  if (me?.modules?.automation?.status === "inactive") return <ModuleLocked name="Auto reminders" description="Payment, stock and appointment reminders that go out on time by themselves" canUpgrade={can("tenant.billing.view")} />
  if (!can("automation.rule.view")) return <NoAccess what="auto reminders" />
  const canEdit = can("automation.rule.edit")
  const d = list.data

  const toggle = async (r: ReminderRow, on: boolean) => {
    setBusy(r.key)
    try {
      await api.put(`/automation/reminders/${r.key}`, { on, settings: r.settings })
      toast.success(on ? `On: ${r.title}` : `Off: ${r.title}`)
      await list.reload()
    } catch (e) {
      toast.error(errorMessage(e))
      // Something needs filling in (an SMS template ID, a team): open the reminder to fix it
      if (on) setOpen(r.key)
    } finally {
      setBusy(null)
    }
  }

  const resume = async () => {
    try {
      await api.put("/automation/settings", { paused: false })
      toast.success("Reminders are running again")
      await list.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const groups = d ? [...new Set(d.data.map((r) => r.group))] : []
  const pct = d ? Math.min(100, Math.round((d.usage.sent / Math.max(1, d.usage.max)) * 100)) : 0
  const row = d?.data.find((r) => r.key === open) ?? null

  return (
    <>
      <PageHeader
        title="Auto reminders"
        description="Switch on what you want. AHEAD sends it on time, so you don't have to remember."
        actions={
          <Link href="/app/m/automation/sent" className={buttonVariants({ variant: "outline", size: "sm" })}>
            <History /> See what was sent
          </Link>
        }
      />

      {list.error && !d ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !d ? (
        <TableSkeleton rows={5} columns={3} />
      ) : (
        <div className="grid gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              <b className="text-foreground">{d.data.filter((r) => r.on).length}</b> of {d.data.length} reminders are on
            </p>
            <div className="flex items-center gap-2.5 text-xs text-muted-foreground" title="Every reminder sent this month counts, on any channel">
              Sent this month
              <span className="h-1.5 w-32 overflow-hidden rounded-full bg-muted" aria-hidden>
                <span className={cn("block h-full", pct >= 90 ? "bg-warning-solid" : "bg-primary")} style={{ width: `${pct}%` }} />
              </span>
              <span className="tabular-nums">{formatNumber(d.usage.sent)} / {formatNumber(d.usage.max)}</span>
            </div>
          </div>

          {d.paused && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-border/60 bg-warning-solid/5 px-4 py-3 text-sm">
              <span><b>All reminders are paused.</b> Nothing is being sent until you resume.</span>
              {canEdit && can("tenant.settings.edit") && <Button size="sm" onClick={() => void resume()}>Resume</Button>}
            </div>
          )}

          {groups.map((g) => (
            <section key={g} className="grid gap-3">
              <div>
                <h2 className="text-sm font-semibold">{g}</h2>
                <p className="text-xs text-muted-foreground">{GROUP_TEXT[g]}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {d.data.filter((r) => r.group === g).map((r) => {
                  const Icon = REMINDER_ICON[r.icon]
                  return (
                    <div key={r.key} className={cn("ui-surface flex flex-col gap-3 p-4 transition-colors", r.on && "border-primary/40")}>
                      <div className="flex items-start gap-3">
                        <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", r.on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                          <Icon className="size-[18px]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm leading-snug font-semibold">{r.title}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{r.description}</p>
                        </div>
                        <Switch
                          aria-label={`${r.on ? "Switch off" : "Switch on"}: ${r.title}`}
                          checked={r.on}
                          disabled={!canEdit || !!r.blocked || busy === r.key}
                          onCheckedChange={(on) => void toggle(r, on)}
                        />
                      </div>
                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-dashed pt-2.5">
                        {r.blocked ? (
                          <span className="text-xs text-muted-foreground">{r.blocked}</span>
                        ) : (
                          <span className="min-w-0 text-xs text-muted-foreground">
                            <span className="text-foreground">{r.summary}</span>
                            {r.on && r.lastSentAt && <span className="block">Last sent {formatDate(r.lastSentAt)}</span>}
                          </span>
                        )}
                        {!r.blocked && (
                          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setOpen(r.key)}>
                            {canEdit ? "Change" : "See"}
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {d && row && (
        <ReminderPanel
          key={row.key}
          row={row}
          sms={d.sms}
          me={d.me}
          roles={d.roles}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            setOpen(null)
            await list.reload()
          }}
        />
      )}
    </>
  )
}
