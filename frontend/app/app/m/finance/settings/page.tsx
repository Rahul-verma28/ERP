"use client"

import * as React from "react"
import { toast } from "sonner"
import { Archive, ArchiveRestore, Check, Pencil, Plus, Target, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PageHeader } from "@/components/app-shell"
import { ConfirmDialog, MoneyInput } from "@/components/common"
import { ErrorState, PageLoading, NoAccessPage } from "@/components/page-states"
import { Pill, Section } from "@/components/page-parts"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useSharedApi } from "@/lib/use-api"
import { formatDate, formatPaise } from "@/lib/format"
import { todayInIndia } from "@contracts/validation"
import { Field } from "@/components/form"
import { InlineSave } from "@/components/save-bar"

// Finance setup: the categories expenses and other income are filed under. Accounts live on Cash & Bank.

interface Category { id: string; name: string; kind: "expense" | "income"; budgetPaise: number | null; isActive?: boolean }

function Categories({ kind }: { kind: "expense" | "income" }) {
  const { can } = useAuth()
  const { data, error, reload } = useSharedApi<{ data: Category[] }>(`/finance/categories?kind=${kind}`)
  const [adding, setAdding] = React.useState("")
  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = React.useState<Category | null>(null)
  const [budget, setBudget] = React.useState<{ id: string; value: number | null } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const title = kind === "expense" ? "Expense categories" : "Income categories"

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      await reload()
      return true
    } catch (e) {
      toast.error(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault()
    const name = adding.trim()
    if (name.length < 2) return toast.error("Use at least 2 characters")
    if (await run(() => api.post("/finance/categories", { kind, name }), `${name} added`)) setAdding("")
  }
  async function rename() {
    if (!renaming) return
    const name = renaming.name.trim()
    if (name.length < 2) return toast.error("Use at least 2 characters")
    if (await run(() => api.patch(`/finance/categories/${renaming.id}`, { name }), "Renamed on every entry too")) setRenaming(null)
  }

  async function saveBudget() {
    if (!budget) return
    if (await run(() => api.patch(`/finance/categories/${budget.id}`, { budgetPaise: budget.value || null }), budget.value ? "Budget saved" : "Budget removed")) setBudget(null)
  }

  return (
    <Section title={title} description={kind === "expense" ? "Rent, salaries, electricity… Set a monthly budget to see spending against it. Renaming one renames it on every expense." : "Interest, rent received, scrap sale…"} flush>
      {error ? <div className="p-4"><ErrorState error={error} onRetry={() => void reload()} /></div> : !data ? <PageLoading /> : (
        <>
          <ul className="divide-y">
            {data.data.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 px-5 py-2">
                {renaming?.id === c.id ? (
                  <form className="flex flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); void rename() }}>
                    <Input autoFocus aria-label="New name" maxLength={60} value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} />
                    <Button type="submit" size="icon-sm" disabled={busy || !renaming.name.trim() || renaming.name.trim() === c.name} aria-label="Save name"><Check /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel" onClick={() => setRenaming(null)}><X /></Button>
                  </form>
                ) : budget?.id === c.id ? (
                  <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); void saveBudget() }}>
                    <span className="text-sm font-medium">{c.name}</span>
                    <span className="ml-auto w-40"><MoneyInput value={budget.value} autoFocus onChange={(v) => setBudget({ id: c.id, value: v })} aria-label={`Monthly budget for ${c.name}`} /></span>
                    <span className="text-xs text-muted-foreground">/ month</span>
                    <Button type="submit" size="icon-sm" disabled={busy || (budget.value || null) === (c.budgetPaise ?? null)} aria-label="Save budget"><Check /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel" onClick={() => setBudget(null)}><X /></Button>
                  </form>
                ) : (
                  <>
                    <span className={c.isActive === false ? "flex items-center gap-2 text-sm font-medium text-muted-foreground" : "flex items-center gap-2 text-sm font-medium"}>{c.name}{c.isActive === false && <Pill color="slate">Inactive</Pill>}</span>
                    <span className="flex items-center gap-0.5">
                      {kind === "expense" && can("finance.expense.edit") && <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" title="Monthly budget" onClick={() => setBudget({ id: c.id, value: c.budgetPaise })}><Target />{c.budgetPaise ? `${formatPaise(c.budgetPaise)}/mo` : "Budget"}</Button>}
                      {can("finance.expense.edit") && <Button variant="ghost" size="icon-sm" title="Rename" aria-label={`Rename ${c.name}`} onClick={() => setRenaming({ id: c.id, name: c.name })}><Pencil /></Button>}
                      {can("finance.expense.edit") && <Button variant="ghost" size="icon-sm" title={c.isActive === false ? "Make active" : "Make inactive"} aria-label={`${c.isActive === false ? "Make active" : "Make inactive"}: ${c.name}`} disabled={busy} onClick={() => void run(() => api.patch(`/finance/categories/${c.id}`, { isActive: c.isActive === false }), c.isActive === false ? `${c.name} is active again` : `${c.name} is inactive`)}>{c.isActive === false ? <ArchiveRestore /> : <Archive />}</Button>}
                      {can("finance.expense.delete") && <Button variant="ghost" size="icon-sm" title="Delete" aria-label={`Delete ${c.name}`} onClick={() => setDeleting(c)}><Trash2 /></Button>}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          {can("finance.expense.create") && (
            <form onSubmit={add} className="flex gap-2 border-t p-4">
              <Input placeholder={kind === "expense" ? "New category, e.g. Packing material" : "New category, e.g. Commission"} aria-label={`New ${kind} category`} maxLength={60} value={adding} onChange={(e) => setAdding(e.target.value)} />
              <Button type="submit" variant="outline" disabled={busy || !adding.trim()}><Plus /> Add</Button>
            </form>
          )}
        </>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        destructive
        title={`Delete ${deleting?.name}?`}
        description="Only a category no entry uses can be deleted. If entries use it, make it inactive instead: old entries keep it, new ones can't pick it."
        confirmLabel="Delete category"
        onConfirm={async () => { await run(() => api.delete(`/finance/categories/${deleting!.id}`), "Category deleted") }}
      />
    </Section>
  )
}

/** Settings for bills on expenses: above an amount, the bill or receipt must be attached */
function ReceiptRule() {
  const { can, reload: reloadMe } = useAuth()
  // The rule lives in the business settings: only those who may see them load it
  const { data, error, reload } = useSharedApi<{ preferences: { finance?: { receiptRequiredAbovePaise: number | null } } }>(can("tenant.settings.view") ? "/tenant/workspace" : null)
  const saved = data?.preferences.finance?.receiptRequiredAbovePaise ?? null
  const [on, setOn] = React.useState<boolean | null>(null)
  const [above, setAbove] = React.useState<number | null | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)
  if (!data) return error ? <ErrorState error={error} onRetry={() => void reload()} /> : null
  const edit = can("tenant.settings.edit")
  const isOn = on ?? saved != null
  const value = above === undefined ? saved : above
  const next = isOn ? value ?? 0 : null
  const dirty = next !== saved
  async function save() {
    setBusy(true)
    try {
      await api.put("/tenant/preferences/finance", { receiptRequiredAbovePaise: next })
      // The expense form reads the rule from /me
      await Promise.all([reload(), reloadMe()])
      setOn(null)
      setAbove(undefined)
      toast.success(next == null ? "Bills are optional on expenses" : next === 0 ? "Every expense needs its bill" : `Expenses above ${formatPaise(next)} need their bill`)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="Bills on expenses" description="Ask for the bill or receipt when an expense is above an amount. Good for audit and GST credit.">
      <div className="grid gap-4">
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" disabled={!edit} checked={isOn} onChange={(e) => setOn(e.target.checked)} />
          <span><span className="font-medium">Bill or receipt is required</span><span className="block text-muted-foreground">An expense can&apos;t be saved without its bill attached.</span></span>
        </label>
        {isOn && (
          <div className="grid max-w-xs gap-1.5">
            <span className="text-sm font-medium">For expenses above</span>
            <MoneyInput value={value} disabled={!edit} onChange={(v) => setAbove(v)} aria-label="Bill needed above" />
            <span className="text-xs text-muted-foreground">0 = every expense</span>
          </div>
        )}
        {edit && <InlineSave dirty={dirty} saving={busy} onDiscard={() => { setOn(null); setAbove(undefined) }} onSave={() => void save()} saveLabel="Save" />}
      </div>
    </Section>
  )
}

/** YYYY-MM-DD of the last day of last month: what most people close once their GST return is filed */
function lastMonthEnd(today: string) {
  const [y, m] = today.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10)
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** Closed months stay as they were reported: nothing up to the chosen day can be added, changed or cancelled */
function BooksLock() {
  const { can } = useAuth()
  const { data, error: loadError, reload } = useSharedApi<{ preferences: { finance?: { lockedUpTo?: string | null } } }>(can("tenant.settings.view") ? "/tenant/workspace" : null)
  const saved = data?.preferences.finance?.lockedUpTo ?? null
  const [on, setOn] = React.useState<boolean | null>(null)
  const [upTo, setUpTo] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [opening, setOpening] = React.useState(false)
  if (!data) return loadError ? <ErrorState error={loadError} onRetry={() => void reload()} /> : null
  const edit = can("tenant.settings.edit")
  const today = todayInIndia()
  const isOn = on ?? saved != null
  const value = upTo ?? saved ?? lastMonthEnd(today)
  const next = isOn ? value : null
  const dirty = next !== saved
  const error = isOn && (!value ? "Choose the date" : value >= today ? "Choose a day before today" : "")
  // An earlier day, or no lock, lets closed entries be changed again
  const opens = saved != null && (next === null || next < saved)
  const discard = () => { setOn(null); setUpTo(null) }
  async function save() {
    setBusy(true)
    try {
      await api.put("/tenant/preferences/finance", { lockedUpTo: next })
      await reload()
      discard()
      toast.success(next ? `Books are locked up to ${formatDate(next)}` : "Books are open")
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="Books lock" description="Close the months you have already reported, for example after filing your GST return." action={saved ? <Pill color="emerald">Locked up to {formatDate(saved)}</Pill> : undefined}>
      <div className="grid gap-4">
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" disabled={!edit} checked={isOn} onChange={(e) => setOn(e.target.checked)} />
          <span><span className="font-medium">Lock old entries</span><span className="block text-muted-foreground">Invoices, purchases, payments, expenses, journals and stock up to this day can&apos;t be added, changed or cancelled by anyone. Payments made today for an old invoice still work.</span></span>
        </label>
        {isOn && (
          <Field label="Locked up to" required error={error || undefined} className="max-w-xs">
            <Input type="date" value={value} max={dayBefore(today)} disabled={!edit} onChange={(e) => setUpTo(e.target.value)} />
          </Field>
        )}
        {edit && <InlineSave dirty={dirty} saving={busy} onDiscard={discard} onSave={() => { if (error) return; if (opens) setOpening(true); else void save() }} saveLabel="Save" />}
      </div>
      <ConfirmDialog
        open={opening}
        onOpenChange={setOpening}
        title="Open closed entries again?"
        description={`${next ? `Entries after ${formatDate(next)} up to ${formatDate(saved ?? "")}` : `Entries up to ${formatDate(saved ?? "")}`} can be changed again. Figures you have already reported may no longer match.`}
        confirmLabel="Open entries"
        onConfirm={save}
      />
    </Section>
  )
}

export default function FinanceSettingsPage() {
  const { can } = useAuth()
  if (!can("finance.expense.view")) return <NoAccessPage title="Finance setup" permission="finance.expense.view" />
  return (
    <div className="grid gap-5">
      <PageHeader title="Finance setup" description="Categories for expenses and other income. Cash and bank accounts are on Cash & Bank; number series are in Settings → Documents." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Categories kind="expense" />
        <Categories kind="income" />
      </div>
      <BooksLock />
      <ReceiptRule />
    </div>
  )
}
