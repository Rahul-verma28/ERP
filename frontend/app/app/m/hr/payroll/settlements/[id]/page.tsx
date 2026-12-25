"use client"

import * as React from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowUpRight, BadgeIndianRupee, CalendarDays, HandCoins, IndianRupee, Lock, Plus, Printer, Trash2, Undo2, Unlock, UserRound } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog, MoneyInput } from "@/components/common"
import { AccountSelect, accountForMethod } from "@/components/finance/forms"
import { Field, FormError } from "@/components/form"
import { NumberStepper } from "@/components/number-stepper"
import { NoAccessPage, PageError, PageLoading } from "@/components/page-states"
import { ActionMenu, BackLink, DetailHeader, Pill, Section, StatGrid } from "@/components/page-parts"
import { AboutCard, RecordHistory } from "@/components/record-kit"
import { InlineSave } from "@/components/save-bar"
import { todayInIndia } from "@contracts/validation"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useFinAccounts } from "@/lib/finance"
import { formatDate, formatPaise } from "@/lib/format"
import { monthLabel, servedLabel, SETTLEMENT_STATUS, type Settlement } from "@/lib/hr"
import { useApi } from "@/lib/use-api"

// Full and final settlement of one person: what to pay, what to take back, then finalise and pay.

function PayDialog({ s, onClose, onSaved }: { s: Settlement; onClose: () => void; onSaved: () => void }) {
  const accounts = useFinAccounts()
  const [accountId, setAccountId] = React.useState("")
  const [paidOn, setPaidOn] = React.useState(todayInIndia())
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const net = s.netPaise
  const amount = formatPaise(Math.abs(net))
  const account = accountId || accountForMethod(accounts.data?.data ?? [], "bank")
  const bal = accounts.data?.data.find((a) => a.id === account)?.balancePaise
  const title = net > 0 ? "Pay settlement" : net < 0 ? "Record money received" : "Mark as settled"
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (net !== 0 && !account) return setError("Choose the account")
    if (paidOn > todayInIndia()) return setError("The date can't be in the future")
    if (paidOn < s.exitOn.slice(0, 10)) return setError("The date must be on or after the last working day")
    setBusy(true)
    try {
      await api.post(`/hr/settlements/${s.id}/pay`, { paidOn, accountId: net === 0 ? null : account })
      toast.success(net > 0 ? `${amount} paid` : net < 0 ? `${amount} received` : "Settled")
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{s.details.employee.name} · {net === 0 ? "nothing left to pay on either side" : amount}. One entry goes to the books{s.deductions.some((d) => d.loanId) ? " and their loans close" : ""}.</DialogDescription></DialogHeader>
        <form onSubmit={save} className="grid gap-4" noValidate>
          {net !== 0 && <Field label={net > 0 ? "Paid from" : "Received in"} required hint={bal !== undefined ? `Balance ${formatPaise(bal)}` : undefined}><AccountSelect value={account} onChange={setAccountId} aria-label={net > 0 ? "Paid from" : "Received in"} /></Field>}
          <Field label={net > 0 ? "Paid on" : net < 0 ? "Received on" : "Date"} required><Input type="date" value={paidOn} min={s.exitOn.slice(0, 10)} max={todayInIndia()} onChange={(e) => { setPaidOn(e.target.value); setError(null) }} /></Field>
          {net > 0 && bal !== undefined && bal < net && <p className="rounded-xl bg-warning-subtle px-3 py-2 text-sm text-warning dark:bg-warning-solid/10">This account has less than this. It will show a negative balance.</p>}
          <FormError message={error} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}><BadgeIndianRupee /> {busy ? "Saving…" : net > 0 ? `Pay ${amount}` : net < 0 ? `Received ${amount}` : "Mark as settled"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Row({ label, note, control, amount, muted }: { label: React.ReactNode; note?: React.ReactNode; control?: React.ReactNode; amount: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
      <div className="min-w-40 flex-1"><p className="text-sm font-medium">{label}</p>{note && <p className="text-xs text-muted-foreground">{note}</p>}</div>
      {control}
      <p className={`ml-auto w-28 text-right text-sm tabular-nums ${muted ? "text-muted-foreground" : "font-medium"}`}>{amount}</p>
    </div>
  )
}

type Extra = { name: string; amountPaise: number | null }
interface Form { leaveDays: string; noticeDays: string; payGratuity: boolean; extras: Extra[]; extraDeductions: Extra[]; loginOff: boolean; itemsReturned: boolean; notes: string }
const formOf = (s: Settlement): Form => ({
  leaveDays: String(s.leaveDays ?? s.details.leave.worked), noticeDays: String(s.noticeDays ?? s.details.notice.worked), payGratuity: s.payGratuity,
  extras: s.extras.map((x) => ({ name: x.name, amountPaise: x.amountPaise })), extraDeductions: s.extraDeductions.map((x) => ({ name: x.name, amountPaise: x.amountPaise })),
  loginOff: s.loginOff, itemsReturned: s.itemsReturned, notes: s.notes ?? "",
})

function ExtraRows({ rows, onChange, disabled, addLabel, placeholder, sign = "" }: { rows: Extra[]; onChange: (rows: Extra[]) => void; disabled: boolean; addLabel: string; placeholder: string; sign?: string }) {
  const set = (i: number, patch: Partial<Extra>) => onChange(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  if (disabled) return rows.map((r, i) => <Row key={i} label={r.name} amount={`${sign}${formatPaise(r.amountPaise ?? 0)}`} />)
  return (
    <>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_9rem_auto] items-center gap-2 px-5 py-3">
          <Input value={r.name} maxLength={60} placeholder={placeholder} onChange={(e) => set(i, { name: e.target.value })} aria-label="Name" />
          <MoneyInput value={r.amountPaise} onChange={(v) => set(i, { amountPaise: v })} aria-label="Amount" />
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 /></Button>
        </div>
      ))}
      {rows.length < 10 && <div className="px-3 py-2"><Button type="button" variant="ghost" size="sm" onClick={() => onChange([...rows, { name: "", amountPaise: null }])}><Plus /> {addLabel}</Button></div>}
    </>
  )
}

export default function SettlementPage() {
  const { id } = useParams<{ id: string }>()
  const { can } = useAuth()
  const allowed = can("hr.payroll.view")
  const { data: s, error, reload } = useApi<Settlement>(allowed ? `/hr/settlements/${id}` : null)
  if (!allowed) return <NoAccessPage title="Settlement" permission="hr.payroll.view" />
  if (error) return <PageError error={error} onRetry={() => void reload()} />
  if (!s) return <PageLoading />
  return <SettlementView key={s.version} s={s} reload={() => void reload()} />
}

function SettlementView({ s, reload }: { s: Settlement; reload: () => void }) {
  const router = useRouter()
  const { can } = useAuth()
  const saved = React.useMemo(() => formOf(s), [s])
  const [f, setF] = React.useState<Form>(saved)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [paying, setPaying] = React.useState(false)
  const [confirm, setConfirm] = React.useState<{ title: string; description: string; label: string; done: string; run: () => Promise<unknown>; destructive?: boolean; leave?: boolean } | null>(null)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF((x) => ({ ...x, [k]: v })); setError(null) }
  const d = s.details
  const draft = s.status === "draft"
  const edit = draft && can("hr.payroll.create")
  const approve = can("hr.payroll.approve")
  const dirty = JSON.stringify(f) !== JSON.stringify(saved)
  const lastDay = s.exitOn.slice(0, 10)
  const early = lastDay > todayInIndia()

  // The same sums the server makes, so totals move while you type
  const by = (base: number, days: string, per: number) => Math.round((base * Number(days || 0)) / per)
  const sum = (rows: { amountPaise: number | null }[]) => rows.reduce((t, r) => t + (r.amountPaise ?? 0), 0)
  const salary = s.earnings.find((x) => x.code === "salary")
  const leave = by(d.leave.basePaise, f.leaveDays, d.leave.per)
  const gratuity = d.gratuity.due && f.payGratuity ? d.gratuity.amountPaise : 0
  const notice = by(d.notice.basePaise, f.noticeDays, d.notice.per)
  const onSalary = s.deductions.filter((x) => !x.manual && !x.loanId && x.code !== "notice")
  const loans = s.deductions.filter((x) => x.loanId)
  const toPay = (salary?.amountPaise ?? 0) + leave + gratuity + sum(f.extras)
  const toTake = sum(onSalary) + notice + sum(loans) + sum(f.extraDeductions)
  const net = toPay - toTake

  async function save() {
    if ([...f.extras, ...f.extraDeductions].some((r) => !r.name.trim() || !r.amountPaise)) return setError("Give each added line a name and an amount")
    if ((Number(f.leaveDays || 0) * 2) % 1) return setError("Leave is paid in whole or half days")
    setBusy(true)
    const same = (typed: string, worked: number) => (Number(typed || 0) === worked ? null : Number(typed || 0))
    const lines = (rows: Extra[]) => rows.map((r) => ({ name: r.name.trim(), amountPaise: r.amountPaise }))
    try {
      await api.put(`/hr/settlements/${s.id}`, { version: s.version, leaveDays: same(f.leaveDays, d.leave.worked), noticeDays: same(f.noticeDays, d.notice.worked), payGratuity: f.payGratuity, extras: lines(f.extras), extraDeductions: lines(f.extraDeductions), loginOff: f.loginOff, itemsReturned: f.itemsReturned, notes: f.notes.trim() || null })
      toast.success("Settlement saved")
      reload()
    } catch (e) {
      setError(e instanceof ApiError ? Object.values(e.fields)[0] ?? errorMessage(e) : errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const act = (path: string) => () => api.post(`/hr/settlements/${s.id}/${path}`, {})
  const off = <span className="text-muted-foreground">{formatPaise(0)}</span>

  return (
    <div className="grid gap-5">
      <BackLink href="/app/m/hr/payroll/settlements">Settlements</BackLink>
      <DetailHeader
        title={d.employee.name}
        initials={d.employee.name}
        pills={<Pill color={SETTLEMENT_STATUS[s.status].color} dot>{SETTLEMENT_STATUS[s.status].label}{s.paidOn ? ` ${formatDate(s.paidOn)}` : ""}</Pill>}
        subtitle={`${d.employee.code} · Joined ${formatDate(d.employee.joinedOn)} · Last day ${formatDate(s.exitOn)} · ${servedLabel(d.monthsServed)}`}
        actions={<>
          <a href={`/print/settlement/${s.id}`} target="_blank" rel="noopener" className={buttonVariants({ variant: "outline" })}><Printer /> Print</a>
          {draft && approve && <Button disabled={dirty || early} title={early ? `From ${formatDate(s.exitOn)}, the last working day` : dirty ? "Save your changes first" : undefined} onClick={() => setConfirm({ title: "Finalise this settlement?", description: "The numbers stop changing with attendance, leave and salary. You can reopen it until it is paid.", label: "Finalise", done: "Settlement finalised", run: act("finalise") })}><Lock /> Finalise</Button>}
          {s.status === "final" && approve && <Button onClick={() => setPaying(true)}><IndianRupee /> {net > 0 ? "Pay" : net < 0 ? "Record money received" : "Mark as settled"}</Button>}
          <ActionMenu items={[
            can("hr.employee.view") && { label: "Employee page", icon: UserRound, href: `/app/m/hr/employees/${s.employeeId}` },
            s.status === "final" && approve && { label: "Reopen", icon: Unlock, onClick: () => setConfirm({ title: "Reopen this settlement?", description: "It goes back to a draft and the numbers are worked out again.", label: "Reopen", done: "Settlement reopened", run: act("reopen") }) },
            s.status === "paid" && approve && { label: "Undo payment", icon: Undo2, onClick: () => setConfirm({ title: "Undo this payment?", description: "Its entry is removed from the books and loans it closed are owed again.", label: "Undo payment", done: "Payment undone", run: act("undo-payment") }) },
            "-",
            edit && { label: "Delete", icon: Trash2, destructive: true, onClick: () => setConfirm({ title: "Delete this settlement?", description: "Your changes here are lost. The person goes back to Not started.", label: "Delete", done: "Settlement deleted", destructive: true, leave: true, run: () => api.delete(`/hr/settlements/${s.id}`) }) },
          ]} />
        </>}
      />
      {draft && early && <p className="rounded-2xl bg-muted px-4 py-2.5 text-sm text-muted-foreground">Still working till {formatDate(s.exitOn)}. The numbers follow attendance and leave until then; you can finalise on the last day.</p>}
      {draft && d.alerts.map((a) => <p key={a.text} className="rounded-2xl bg-warning-subtle px-4 py-2.5 text-sm text-warning dark:bg-warning-solid/10">{a.text} <Link href={a.href} className="font-semibold underline underline-offset-2">Open payroll</Link></p>)}
      <StatGrid items={[
        { label: "To pay", icon: IndianRupee, color: "blue", value: formatPaise(toPay) },
        { label: "To take back", icon: ArrowUpRight, color: "rose", value: formatPaise(toTake) },
        net < 0 ? { label: "Employee owes you", icon: HandCoins, value: formatPaise(-net), color: "rose" } : { label: "Net to employee", icon: IndianRupee, color: "blue", value: formatPaise(net) },
        s.status === "paid" ? { label: "Paid on", icon: CalendarDays, color: "slate", value: formatDate(s.paidOn!), hint: s.account ?? undefined } : { label: "Pay by", icon: CalendarDays, color: "slate", value: formatDate(d.payBy), hint: "2 working days after the last day" },
      ]} />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Section title="To pay" flush>
          <div className="divide-y">
            {salary ? <Row label={salary.name} note={salary.note} amount={formatPaise(salary.amountPaise)} />
              : <Row label={`Salary for ${monthLabel(d.salary.month)}`} note={d.salary.inPayroll ? <>In payroll, so not added here · <Link href={`/app/m/hr/payroll/${d.salary.inPayroll.runId}`} className="font-medium text-primary hover:underline">Open payroll</Link></> : "No paid days this month"} amount={formatPaise(0)} muted />}
            <Row label="Leave encashment" note={`${d.leave.types.map((t) => t.name).join(", ") || "Unused leave"} · ${Number(f.leaveDays || 0)} day${Number(f.leaveDays || 0) === 1 ? "" : "s"} × ${formatPaise(d.leave.ratePaise)}${edit ? ` · ${d.leave.worked} left this leave year` : ""}`} amount={formatPaise(leave)} muted={!leave}
              control={edit && <NumberStepper size="sm" decimals step={0.5} max={365} suffix="days" value={f.leaveDays} onChange={(v) => set("leaveDays", v)} className="w-36" aria-label="Leave days to pay" />} />
            <Row label="Gratuity" note={d.gratuity.note} amount={gratuity ? formatPaise(gratuity) : off}
              control={edit && d.gratuity.due && <Switch checked={f.payGratuity} onCheckedChange={(v) => set("payGratuity", v)} aria-label="Pay gratuity" />} />
            <ExtraRows rows={f.extras} onChange={(v) => set("extras", v)} disabled={!edit} addLabel="Add bonus or other pay" placeholder="e.g. Diwali bonus" />
            <div className="flex justify-between bg-muted/50 px-5 py-3 text-sm font-semibold"><span>Total</span><span className="tabular-nums">{formatPaise(toPay)}</span></div>
          </div>
        </Section>
        <Section title="To take back" flush>
          <div className="divide-y">
            {onSalary.map((x) => <Row key={x.name} label={x.name} note={x.note} amount={formatPaise(x.amountPaise)} />)}
            <Row label="Notice not served" note={`${d.notice.note} · ${Number(f.noticeDays || 0)} day${Number(f.noticeDays || 0) === 1 ? "" : "s"} × ${formatPaise(d.notice.ratePaise)}`} amount={formatPaise(notice)} muted={!notice}
              control={edit && <NumberStepper size="sm" max={365} suffix="days" value={f.noticeDays} onChange={(v) => set("noticeDays", v)} className="w-36" aria-label="Notice days to take back" />} />
            {loans.map((x) => <Row key={x.loanId} label={x.name} note={x.note} amount={formatPaise(x.amountPaise)} />)}
            <ExtraRows rows={f.extraDeductions} onChange={(v) => set("extraDeductions", v)} disabled={!edit} addLabel="Add other deduction" placeholder="e.g. TDS, unreturned phone" />
            <div className="flex justify-between bg-muted/50 px-5 py-3 text-sm font-semibold"><span>Total</span><span className="tabular-nums">{formatPaise(toTake)}</span></div>
          </div>
        </Section>
      </div>

      <Section>
        <div className="grid gap-4">
          {s.login && <label className="flex items-center gap-2.5 text-sm"><Checkbox checked={f.loginOff} disabled={!edit || !s.login.canChange} onCheckedChange={(v) => set("loginOff", v === true)} /> <span>Switch off login after the last day{!s.login.active && <span className="text-muted-foreground"> · already off</span>}</span></label>}
          <label className="flex items-center gap-2.5 text-sm"><Checkbox checked={f.itemsReturned} disabled={!edit} onCheckedChange={(v) => set("itemsReturned", v === true)} /> Company items returned</label>
          {(edit || s.notes) && <Field label="Note" hint={edit ? "Printed on the statement" : undefined}><Textarea rows={2} maxLength={500} value={f.notes} disabled={!edit} onChange={(e) => set("notes", e.target.value)} placeholder="Optional" /></Field>}
          <FormError message={error} />
          <InlineSave dirty={edit && dirty} saving={busy} onSave={() => void save()} onDiscard={() => { setF(saved); setError(null) }} />
        </div>
      </Section>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <RecordHistory kind="settlement" id={s.id} created={{ at: s.createdAt }} />
        <AboutCard id={s.id} createdAt={s.createdAt} updatedAt={s.updatedAt} className="h-fit" />
      </div>

      {paying && <PayDialog s={s} onClose={() => setPaying(false)} onSaved={() => { setPaying(false); reload() }} />}
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} destructive={confirm?.destructive} title={confirm?.title ?? ""} description={confirm?.description} confirmLabel={confirm?.label ?? "OK"}
        onConfirm={async () => { try { await confirm!.run(); toast.success(confirm!.done); if (confirm!.leave) router.push("/app/m/hr/payroll/settlements"); else reload() } catch (e) { toast.error(errorMessage(e)) } }} />
    </div>
  )
}
