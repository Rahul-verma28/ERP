"use client"

import * as React from "react"
import Link from "next/link"
import { DataList, type Column, type ListLoader } from "@/components/data-list"
import { NoAccess } from "@/components/page-states"
import { REMINDERS, type SentRow } from "@/lib/automation"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { cn } from "@/lib/utils"

// Auto reminders › What was sent (wireframe 3): every reminder sent or not sent, newest first,
// with the reason in one line and the fix as a link. Kept for 90 days.

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })

const load: ListLoader<SentRow> = async ({ params, limit, cursor }) => {
  const page = Math.floor(Number(cursor ?? 0) / limit) + 1
  const q = new URLSearchParams(Object.entries({ ...params, page: String(page), pageSize: String(Math.max(10, limit)) }).filter(([, v]) => v))
  const res = await api.get<{ data: SentRow[]; total: number }>(`/automation/sent?${q}`)
  const start = (page - 1) * limit
  return { data: res.data, total: res.total, nextCursor: start + limit < res.total ? String(start + limit) : null } as never
}

export default function RemindersSentPage() {
  const { can } = useAuth()
  if (!can("automation.rule.view")) return <NoAccess what="auto reminders" />

  const columns: Column<SentRow>[] = [
    { key: "at", header: "When", hideable: false, cell: (r) => <span className="whitespace-nowrap">{when(r.at)}</span>, csv: (r) => r.at },
    {
      key: "what",
      header: "What",
      hideable: false,
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{r.what}</p>
          {r.record && <p className="text-xs text-muted-foreground">{r.record}</p>}
        </div>
      ),
      csv: (r) => `${r.what}${r.record ? ` · ${r.record}` : ""}`,
    },
    { key: "to", header: "To", cell: (r) => r.to ?? <span className="text-muted-foreground">—</span>, csv: (r) => r.to },
    {
      key: "result",
      header: "Result",
      cell: (r) => (
        <div className="grid justify-items-start gap-0.5">
          <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium", r.sent ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : r.quiet ? "bg-muted text-muted-foreground" : "bg-red-500/10 text-red-700 dark:text-red-400")}>{r.sent ? "Sent" : r.quiet ? "Nothing due" : "Not sent"}</span>
          {r.reason && (
            <span className="text-xs text-muted-foreground">
              {r.reason}{" "}
              {r.fix && <Link href={r.fix.href} className="font-medium text-primary hover:underline">{r.fix.label}</Link>}
            </span>
          )}
        </div>
      ),
      csv: (r) => (r.sent ? "Sent" : r.quiet ? "Nothing due" : `Not sent: ${r.reason ?? ""}`),
    },
  ]

  return (
    <DataList<SentRow>
      id="reminders-sent"
      load={load}
      searchPlaceholder="Search customer or invoice no."
      tabs
      presetLabel="Result"
      presets={[
        { key: "all", label: "All", params: {} },
        { key: "sent", label: "Sent", params: { result: "sent" } },
        { key: "not_sent", label: "Not sent", params: { result: "not_sent" } },
      ]}
      defaultPreset="all"
      header={{ breadcrumb: "Auto reminders › What was sent", title: "What was sent", description: "Every reminder AHEAD sent or could not send, newest first. Kept for 90 days." }}
      columns={columns}
      filters={[{ key: "key", label: "Reminder", options: REMINDERS.map((r) => ({ value: r.key, label: r.title })) }]}
      exportName="reminders-sent"
      emptyState={
        <div className="grid justify-items-center gap-2 py-10 text-center">
          <p className="font-semibold">Nothing sent yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">Switch on a reminder in Auto reminders. Each one it sends shows here.</p>
          <Link href="/app/m/automation" className="text-sm font-medium text-primary hover:underline">Go to Auto reminders</Link>
        </div>
      }
    />
  )
}
