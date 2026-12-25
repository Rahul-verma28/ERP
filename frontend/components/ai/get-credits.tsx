"use client"

import * as React from "react"
import { Clock, ExternalLink, Loader2, Plus, Send } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Field } from "@/components/form"
import { NumberStepper } from "@/components/number-stepper"
import type { ExtraCredits } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { formatDate, formatNumber, formatPaise } from "@/lib/format"
import { cn } from "@/lib/utils"

// Settings › AI › Get more credits: extra credits on top of the plan. A business billed by AHEAD
// pays through a payment link; a partner's client asks its partner, who bills it. One order or
// one request at a time: a new amount replaces what was waiting.

const PACKS = [1000, 5000, 10000] as const
const MIN = 100
const MAX = 1_000_000

interface Quote { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number }

export function GetCreditsButton({ info, onClick }: { info: ExtraCredits; onClick: () => void }) {
  return <Button type="button" size="sm" onClick={onClick}><Plus /> {info.billedBy.kind === "partner" ? "Ask for more credits" : "Get more credits"}</Button>
}

/** The line under the credits: an order waiting for payment, or a request with the partner */
export function CreditsWaiting({ info, onChange }: { info: ExtraCredits; onChange: () => void }) {
  const [opening, setOpening] = React.useState(false)
  const box = "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-warning-border bg-warning-subtle px-4 py-3 text-warning"
  if (info.order) {
    const o = info.order
    return (
      <div className={box}>
        <span className="flex min-w-56 flex-1 items-start gap-2">
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span><span className="font-medium">{formatNumber(o.credits)} credits are waiting for payment.</span> They arrive as soon as you pay. Pay by {formatDate(o.expiresAt)}.</span>
        </span>
        <span className="flex flex-wrap gap-2 text-foreground">
          <Button type="button" size="sm" variant="outline" onClick={onChange} disabled={opening}>Change amount</Button>
          <Button type="button" size="sm" disabled={opening} onClick={async () => {
            setOpening(true)
            try {
              window.location.href = (await api.post<{ url: string }>(`/billing/orders/${o.id}/link`)).url
            } catch (e) {
              toast.error(errorMessage(e))
              setOpening(false)
            }
          }}>
            {opening ? <Loader2 className="animate-spin" /> : <ExternalLink />} {opening ? "Opening…" : `Pay ${formatPaise(o.totalPaise)}`}
          </Button>
        </span>
      </div>
    )
  }
  if (info.ask && info.billedBy.kind === "partner") {
    return (
      <div className={box}>
        <span className="flex min-w-56 flex-1 items-start gap-2">
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span><span className="font-medium">Asked {info.billedBy.name} for {formatNumber(info.ask.credits)} credits</span> on {formatDate(info.ask.askedAt)}. They bill you and add the credits.</span>
        </span>
        <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={onChange}>Change amount</Button>
      </div>
    )
  }
  return null
}

export function GetCreditsDialog({ info, each, onClose, onDone }: { info: ExtraCredits; /** "about 2 credits a question or bill" */ each: string; onClose: () => void; onDone: (next?: ExtraCredits) => void }) {
  const partner = info.billedBy.kind === "partner" ? info.billedBy.name : null
  const before = info.order?.credits ?? info.ask?.credits ?? null
  const isPack = before === null || (PACKS as readonly number[]).includes(before)
  const [pack, setPack] = React.useState<number | "other">(before === null ? 1000 : isPack ? before : "other")
  const [other, setOther] = React.useState(isPack ? "" : String(before))
  const [priced, setPriced] = React.useState<{ credits: number; quote: Quote } | null>(null)
  const [problem, setProblem] = React.useState<{ credits: number; text: string } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const credits = pack === "other" ? Number(other) || 0 : pack
  const valid = credits >= MIN && credits <= MAX
  const quote = valid && priced?.credits === credits ? priced.quote : null
  const tax = quote ? quote.cgstPaise + quote.sgstPaise + quote.igstPaise : 0

  // The exact amount with GST comes from AHEAD, a moment after the number stops changing
  React.useEffect(() => {
    if (!valid || partner) return
    let live = true
    const t = setTimeout(() => {
      api.post<Quote>("/billing/credits/quote", { credits }).then(
        (q) => live && setPriced({ credits, quote: q }),
        (e) => live && setProblem({ credits, text: errorMessage(e) }),
      )
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [credits, valid, partner])

  const submit = async () => {
    setBusy(true)
    try {
      if (partner) {
        const next = await api.post<ExtraCredits>("/billing/credits/ask", { credits })
        toast.success(`${partner} has been asked for ${formatNumber(credits)} credits.`)
        return onDone(next)
      }
      const o = await api.post<{ linkUrl: string | null }>("/billing/credits/orders", { credits })
      if (o.linkUrl) window.location.href = o.linkUrl
      else {
        // The payment service was down for a moment: the order is kept and can be paid from the page
        toast.success("Your order is saved. Pay for it from this page in a minute.")
        onDone()
      }
    } catch (e) {
      toast.error(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{partner ? "Ask for more AI credits" : "Get more AI credits"}</DialogTitle>
          <DialogDescription>Used after your plan’s credits run out each month. They don’t expire.</DialogDescription>
        </DialogHeader>
        <form id="get-credits" className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (valid && !busy && (partner || quote)) void submit() }}>
          <div className="grid gap-4">
            <div role="radiogroup" aria-label="How many credits" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[...PACKS, "other" as const].map((p) => (
                <button key={p} type="button" role="radio" aria-checked={pack === p} disabled={busy} onClick={() => setPack(p)}
                  className={cn("grid gap-0.5 rounded-xl border px-3 py-2.5 text-center transition-colors", pack === p ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60")}>
                  <span className="text-sm font-semibold tabular-nums">{p === "other" ? "Other" : formatNumber(p)}</span>
                  <span className={cn("text-xs", pack !== p && "text-muted-foreground")}>{p === "other" ? "You choose" : partner ? "credits" : formatPaise(p * info.unitPaise, true)}</span>
                </button>
              ))}
            </div>
            {pack === "other" && (
              <Field label="How many credits" required error={other !== "" && !valid ? `Between ${formatNumber(MIN)} and ${formatNumber(MAX)}` : undefined} hint={each.charAt(0).toUpperCase() + each.slice(1)}>
                <NumberStepper value={other} onChange={setOther} step={100} max={MAX} disabled={busy} placeholder="e.g. 2500" autoFocus />
              </Field>
            )}
          </div>
          {partner ? (
            <p className="rounded-xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">{partner} bills your business, so the request goes to them. They tell you the amount and add the credits.</p>
          ) : (
            <div className="grid min-h-28 content-center rounded-xl bg-muted/50 px-4 py-3 text-sm" aria-live="polite">
              {!valid ? (
                <p className="text-center text-muted-foreground">Enter how many credits to see the amount.</p>
              ) : quote ? (
                <dl className="grid gap-1">
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{formatNumber(credits)} credits at {formatPaise(info.unitPaise)} each</dt><dd className="tabular-nums">{formatPaise(quote.taxablePaise)}</dd></div>
                  {tax > 0 && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">GST{quote.igstPaise ? " (IGST)" : " (CGST + SGST)"}</dt><dd className="tabular-nums">{formatPaise(tax)}</dd></div>}
                  <div className="mt-1 flex justify-between gap-3 border-t pt-2 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatPaise(quote.totalPaise)}</dd></div>
                </dl>
              ) : problem?.credits === credits ? (
                <p className="text-center text-destructive">{problem.text}</p>
              ) : (
                <Skeleton className="h-20" />
              )}
            </div>
          )}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="get-credits" disabled={busy || !valid || (!partner && !quote)}>
            {busy ? <Loader2 className="animate-spin" /> : partner ? <Send /> : null}
            {partner ? (busy ? "Sending…" : `Ask ${partner}`) : busy ? "Opening payment…" : quote ? `Pay ${formatPaise(quote.totalPaise)}` : "Pay"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
