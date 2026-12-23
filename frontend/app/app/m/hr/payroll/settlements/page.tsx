"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { DoorOpen } from "lucide-react"
import { EmptyState } from "@/components/common"
import { DataList, localList, type Column, type ViewPreset } from "@/components/data-list"
import { NoAccessPage } from "@/components/page-states"
import { Avatar, Pill } from "@/components/page-parts"
import { HrTabs, TABS } from "@/components/hr/pickers"
import { todayInIndia } from "@contracts/validation"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDate, formatPaise } from "@/lib/format"
import { SETTLEMENT_STATUS, type Settlement, type SettlementRow } from "@/lib/hr"

// Everyone who is leaving or has left, and where their full and final settlement stands.

const PRESETS: ViewPreset[] = [{ key: "all", label: "All", params: {} }, { key: "open", label: "To settle", params: { status: "open" } }, { key: "paid", label: "Paid", params: { status: "paid" } }]

export default function SettlementsPage() {
  const router = useRouter()
  const { can } = useAuth()
  const [opening, setOpening] = React.useState(false)
  if (!can("hr.payroll.view")) return <NoAccessPage title="Settlements" permission="hr.payroll.view" />

  async function open(r: SettlementRow) {
    if (r.settlementId) return router.push(`/app/m/hr/payroll/settlements/${r.settlementId}`)
    if (!can("hr.payroll.create") || opening) return
    setOpening(true)
    try {
      const s = await api.post<Settlement>("/hr/settlements", { employeeId: r.id })
      router.push(`/app/m/hr/payroll/settlements/${s.id}`)
    } catch (e) {
      toast.error(errorMessage(e))
      setOpening(false)
    }
  }

  const late = (r: SettlementRow) => r.status !== "paid" && r.payBy < todayInIndia()
  const columns: Column<SettlementRow>[] = [
    { key: "employee", header: "Employee", hideable: false, sort: (r) => r.employee, csv: (r) => r.employee, cell: (r) => <span className="flex items-center gap-2.5"><Avatar name={r.employee} className="size-8" /><span><span className="block font-medium">{r.employee}</span><span className="block text-xs text-muted-foreground">{r.employeeCode}</span></span></span> },
    { key: "exitOn", header: "Last day", sort: (r) => r.exitOn, csv: (r) => r.exitOn, cell: (r) => formatDate(r.exitOn) },
    { key: "payBy", header: "Pay by", sort: (r) => r.payBy, csv: (r) => r.payBy, cell: (r) => <span className={late(r) ? "font-medium text-danger" : undefined}>{formatDate(r.payBy)}</span> },
    { key: "net", header: "Amount", align: "right", sort: (r) => r.netPaise ?? 0, csv: (r) => (r.netPaise ?? 0) / 100, cell: (r) => r.netPaise === null ? <span className="text-muted-foreground">—</span> : <span className="font-semibold tabular-nums">{formatPaise(Math.abs(r.netPaise))}{r.netPaise < 0 && <span className="block text-xs font-normal text-danger">Employee owes you</span>}</span> },
    { key: "status", header: "Status", csv: (r) => SETTLEMENT_STATUS[r.status].label, cell: (r) => <Pill color={SETTLEMENT_STATUS[r.status].color} dot>{SETTLEMENT_STATUS[r.status].label}{r.paidOn ? ` ${formatDate(r.paidOn)}` : ""}</Pill> },
  ]
  return (
    <>
      <HrTabs tabs={TABS.payroll} active="settlements" />
      <DataList<SettlementRow>
        id="hr-settlements"
        load={localList(async (p) => (await api.get<{ data: SettlementRow[] }>("/hr/settlements")).data.filter((r) => !p.status || (p.status === "open" ? r.status !== "paid" : r.status === p.status)), (r, q) => `${r.employee} ${r.employeeCode}`.toLowerCase().includes(q))}
        header={{ title: "Settlements", description: "Last salary, leave, notice and loans of people who leave, settled in one go." }}
        columns={columns}
        rowClick={(r) => void open(r)}
        searchPlaceholder="Search employee"
        presetLabel="Show"
        presets={PRESETS}
        exportName="settlements"
        emptyState={<EmptyState icon={DoorOpen} title="Nobody to settle" description="A person shows up here once their last working day is set: Employees › Mark as leaving." />}
      />
    </>
  )
}
