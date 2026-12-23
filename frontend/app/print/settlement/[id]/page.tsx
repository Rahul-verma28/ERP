"use client"

import * as React from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageError } from "@/components/page-states"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDate, formatPaise } from "@/lib/format"
import { amountInWords } from "@/lib/money"
import { servedLabel, type Settlement } from "@/lib/hr"

// The full and final settlement statement, to print, sign and keep.
export default function SettlementPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = React.use(params)
  const { status, me } = useAuth()
  const [s, setS] = React.useState<Settlement | null>(null)
  const [error, setError] = React.useState<Error | null>(null)

  React.useEffect(() => {
    if (status !== "authenticated") return
    api.get<Settlement>(`/hr/settlements/${id}`).then(setS).catch(setError)
  }, [status, id])

  if (status === "anonymous") return <p className="p-8 text-sm">Please sign in to see this settlement.</p>
  if (error) return <PageError error={error} />
  if (!s) return <p className="p-8 text-sm text-neutral-500">Preparing statement…</p>
  const e = s.details.employee
  const owes = s.netPaise < 0
  const rows = Math.max(s.earnings.length, s.deductions.length)
  const cell = (x?: { name: string; note?: string }) => x && <>{x.name}{x.note && <span className="block text-xs text-neutral-500">{x.note}</span>}</>

  return (
    <div className="min-h-svh bg-neutral-100 print:bg-white">
      <div className="sticky top-0 flex justify-center border-b bg-white p-3 print:hidden">
        <Button onClick={() => window.print()}><Printer /> Print or save as PDF</Button>
      </div>
      <div className="mx-auto max-w-[210mm] py-6 print:max-w-none print:py-0">
        <article className="bg-white p-6 text-sm text-neutral-900 shadow-sm sm:p-10 print:shadow-none">
          <header className="flex flex-wrap items-start justify-between gap-6 border-b border-neutral-200 pb-5">
            <div>
              <p className="text-lg font-semibold">{s.company.name}</p>
              {me?.tenant?.gstin && <p className="text-neutral-600">GSTIN: <span className="font-mono">{me.tenant.gstin}</span></p>}
            </div>
            <div className="text-right">
              <p className="text-xl font-semibold tracking-tight uppercase">Full and final settlement</p>
              <p className="font-mono text-xs text-neutral-500">{s.number}</p>
            </div>
          </header>
          {s.status === "draft" && <p className="mt-4 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800">Draft: this settlement is not final yet, the numbers may change.</p>}

          <section className="grid gap-x-8 gap-y-1.5 border-b border-neutral-200 py-5 sm:grid-cols-2">
            {([
              ["Employee", e.name], ["Employee ID", e.code], ["Designation", e.designation], ["Department", e.department],
              ["Date of joining", formatDate(e.joinedOn)], ["Last working day", formatDate(s.exitOn)], ["Time served", servedLabel(s.details.monthsServed)], ["PAN", e.pan], ["UAN", e.uan],
              ["Bank", e.bank?.bankName], ["Account", e.bank?.accountNo ? `•••• ${e.bank.accountNo.slice(-4)}` : null],
            ] as [string, React.ReactNode][]).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => (
              <p key={k} className="flex justify-between gap-3"><span className="text-neutral-500">{k}</span><span className="text-right font-medium">{v}</span></p>
            ))}
          </section>

          <table className="mt-5 w-full border border-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-xs text-neutral-600 uppercase">
              <tr><th className="border-b px-3 py-2 text-left font-semibold">To pay</th><th className="border-b px-3 py-2 text-right font-semibold">Amount</th><th className="border-b border-l px-3 py-2 text-left font-semibold">To take back</th><th className="border-b px-3 py-2 text-right font-semibold">Amount</th></tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }, (_, i) => {
                const a = s.earnings[i]
                const b = s.deductions[i]
                return (
                  <tr key={i} className="align-top">
                    <td className="px-3 py-1.5">{cell(a)}</td><td className="px-3 py-1.5 text-right tabular-nums">{a ? formatPaise(a.amountPaise) : ""}</td>
                    <td className="border-l px-3 py-1.5">{cell(b)}</td><td className="px-3 py-1.5 text-right tabular-nums">{b ? formatPaise(b.amountPaise) : ""}</td>
                  </tr>
                )
              })}
              <tr className="border-t bg-neutral-50 font-semibold"><td className="px-3 py-2">Total</td><td className="px-3 py-2 text-right tabular-nums">{formatPaise(s.grossPaise)}</td><td className="border-l px-3 py-2">Total</td><td className="px-3 py-2 text-right tabular-nums">{formatPaise(s.deductionsPaise)}</td></tr>
            </tbody>
          </table>

          <section className="mt-5 flex flex-wrap items-end justify-between gap-4 rounded border border-neutral-300 bg-neutral-50 p-4">
            <div><p className="text-xs font-medium tracking-wide text-neutral-500 uppercase">{owes ? "Employee to pay" : "Net to employee"}</p><p className="text-2xl font-bold tabular-nums">{formatPaise(Math.abs(s.netPaise))}</p><p className="text-neutral-600">{amountInWords(Math.abs(s.netPaise))}</p></div>
            <p className="text-right text-neutral-600">{s.paidOn ? `${owes ? "Received" : "Paid"} on ${formatDate(s.paidOn)}` : `Pay by ${formatDate(s.details.payBy)}`}</p>
          </section>
          {s.notes && <p className="mt-4 whitespace-pre-line text-neutral-700">{s.notes}</p>}
          <p className="mt-6 text-neutral-600">I have checked this statement. Nothing else is due to me or from me once this amount is settled.</p>
          <div className="mt-16 flex justify-between gap-8 text-xs text-neutral-600">
            <p className="w-56 border-t border-neutral-400 pt-1.5 text-center">{e.name}</p>
            <p className="w-56 border-t border-neutral-400 pt-1.5 text-center">For {s.company.name}</p>
          </div>
        </article>
      </div>
    </div>
  )
}
