"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/common"
import { Field, FormError, NativeSelect } from "@/components/form"
import { todayInIndia } from "@contracts/validation"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatDate, formatPaise } from "@/lib/format"
import { PAYMENT_METHODS } from "@/lib/money"

// The customer's khata: everything billed and received, with a running balance.
// Above zero the customer owes; below zero the business holds the customer's money.

export interface LedgerRow {
  id: string
  date: string
  type: string
  number: string | null
  documentId: string | null
  against: string | null
  method: string | null
  reference: string | null
  debitPaise: number
  creditPaise: number
  balancePaise: number
}
export interface Ledger {
  contact: { id: string; name: string; phone: string | null; email: string | null; gstin: string | null; address: Record<string, string> | null; creditLimitPaise: number | null }
  from: string | null
  to: string | null
  broughtForwardPaise: number
  rows: LedgerRow[]
  closingPaise: number
  balancePaise: number
  advancePaise: number
  creditPaise: number
  aging: { label: string; amountPaise: number }[]
  openingBalance: { id: string; date: string; totalPaise: number; paidPaise: number } | null
}

const methodLabel = (m: string | null) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m ?? ""

export function ledgerDocument(r: LedgerRow) {
  const label: Record<string, string> = {
    invoice: "Invoice",
    credit_note: "Credit note",
    debit_note: "Debit note",
    opening_balance: "Opening balance",
    receipt: `Payment · ${methodLabel(r.method)}${r.against ? ` · ${r.against}` : ""}`,
    advance: `Advance · ${methodLabel(r.method)}`,
    refund: `Refund · ${methodLabel(r.method)}${r.against ? ` · ${r.against}` : ""}`,
    reversal: `Reversal${r.against ? ` · ${r.against}` : ""}`,
  }
  return { label: label[r.type] ?? r.type, number: r.number }
}

/** "₹5,000.00" when owed; "₹5,000.00 Cr" when the business holds the customer's money. */
export const ledgerBalance = (paise: number) => (paise < 0 ? `${formatPaise(-paise)} Cr` : formatPaise(paise))

export const ledgerHref = (r: LedgerRow) =>
  r.type === "invoice" ? `/app/m/billing/${r.id}` : r.type === "credit_note" ? `/app/m/billing/credit-notes/${r.id}` : r.type === "debit_note" ? `/app/m/billing/debit-notes/${r.id}` : r.type === "receipt" && r.documentId && r.against ? `/app/m/billing/${r.documentId}` : null

/** Start of the financial year holding today, as YYYY-MM-DD. */
export function fyStart(today: string, startMonth: number) {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  return `${m >= startMonth ? y : y - 1}-${String(startMonth).padStart(2, "0")}-01`
}

export function OpeningDialog({ contactId, current, onClose, onSaved }: { contactId: string; current: Ledger["openingBalance"]; onClose: () => void; onSaved: () => void }) {
  const { me } = useAuth()
  const today = todayInIndia()
  const [amount, setAmount] = React.useState<number | null>(current?.totalPaise ?? null)
  const [date, setDate] = React.useState(current?.date.slice(0, 10) ?? fyStart(today, me?.tenant?.fyStartMonth ?? 4))
  const [error, setError] = React.useState<string | null>(null)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [busy, setBusy] = React.useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!amount) return setErrors({ amountPaise: "Enter an amount" })
    setBusy(true)
    setError(null)
    try {
      await api.put(`/customers/${contactId}/opening-balance`, { amountPaise: amount, date })
      toast.success("Opening balance saved")
      onSaved()
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields)
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Opening balance</DialogTitle>
          <DialogDescription>What this customer already owed you before you started using AHEAD. It is not counted as a sale.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount owed" error={errors.amountPaise}><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
            <Field label="As on date" error={errors.date}><Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <FormError message={error} />
          <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function OpeningPaymentDialog({ opening, onClose, onSaved }: { opening: NonNullable<Ledger["openingBalance"]>; onClose: () => void; onSaved: () => void }) {
  const left = opening.totalPaise - opening.paidPaise
  const [amount, setAmount] = React.useState<number | null>(left)
  const [method, setMethod] = React.useState("cash")
  const [reference, setReference] = React.useState("")
  const [paidOn, setPaidOn] = React.useState(todayInIndia())
  const [error, setError] = React.useState<string | null>(null)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [busy, setBusy] = React.useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!amount) return setErrors({ amountPaise: "Enter an amount" })
    setBusy(true)
    setError(null)
    try {
      await api.post(`/opening-balances/${opening.id}/payments`, { amountPaise: amount, method, reference: reference || null, paidOn })
      toast.success("Payment recorded")
      onSaved()
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields)
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>Left on the opening balance: {formatPaise(left)}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount" error={errors.amountPaise}><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
            <Field label="Date"><Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
            <Field label="Method">
              <NativeSelect value={method} onChange={(e) => setMethod(e.target.value)}>
                {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Reference" hint="UPI ref, cheque no., etc."><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          </div>
          <FormError message={error} />
          <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Record payment"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

