"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"
import { PageHeader } from "@/components/app-shell"
import { PageLoading, NoAccessPage } from "@/components/page-states"
import { BudgetReport, CashFlow, DayBook, GstSummary, ProfitLoss } from "@/components/finance/reports"
import { useAuth } from "@/lib/auth"
import { TabBar } from "@/components/ui/blocks"

// Reports for the owner: profit, where the money went, GST to pay, budget and each day.
// The balance sheet and trial balance are on Accountant.

type Tab = "pl" | "cash" | "gst" | "budget" | "day"
const TABS: [Tab, string][] = [["pl", "Profit & loss"], ["cash", "Cash flow"], ["gst", "GST summary"], ["budget", "Budget"], ["day", "Day book"]]

export default function FinanceReportsPage() {
  return <React.Suspense fallback={<PageLoading />}><Reports /></React.Suspense>
}

function Reports() {
  const { can, me } = useAuth()
  const search = useSearchParams()
  const tab = (TABS.find(([k]) => k === search.get("tab"))?.[0] ?? "pl") as Tab
  if (!can("finance.expense.view")) return <NoAccessPage title="Finance reports" permission="finance.expense.view" />
  const fy = me?.tenant?.fyStartMonth ?? 4
  return (
    <div className="grid gap-4">
      <PageHeader title="Finance reports" description="Profit, where the money went, GST to pay, budget against spending, and what happened each day." />
      <TabBar label="Reports" tabs={TABS.map(([key, label]) => ({ key, label }))} value={tab} onChange={(k) => window.history.replaceState(null, "", `/app/m/finance/reports${k === "pl" ? "" : `?tab=${k}`}`)} />
      {tab === "pl" && <ProfitLoss fy={fy} />}
      {tab === "cash" && <CashFlow fy={fy} />}
      {tab === "gst" && <GstSummary fy={fy} />}
      {tab === "budget" && <BudgetReport />}
      {tab === "day" && <DayBook />}
    </div>
  )
}
