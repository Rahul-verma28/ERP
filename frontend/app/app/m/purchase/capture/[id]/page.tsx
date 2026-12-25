"use client"

import * as React from "react"
import Link from "next/link"
import { AlertTriangle, CheckCircle2, ExternalLink, FileText, Sparkles, XCircle } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader } from "@/components/app-shell"
import { NoAccessPage, PageError, PageLoading } from "@/components/page-states"
import type { Capture, CaptureCheck } from "@/lib/ai"
import { useAuth } from "@/lib/auth"
import { useFileLink } from "@/lib/files"
import { formatPaise } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"

// Purchase › Read a bill › check (wireframe 2): the bill beside what AI read from it, the checks
// done in code, the matched supplier and items. "Open in bill form" fills the normal form;
// nothing is saved until the person saves there.

const ICON = { ok: CheckCircle2, warn: AlertTriangle, error: XCircle }
const TONE = { ok: "text-success ", warn: "text-warning ", error: "text-destructive" }
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—")

export default function CapturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = React.use(params)
  const { can } = useAuth()
  const cap = useApi<Capture>(can("inventory.supplier_bill.create") ? `/ai/capture/${id}` : null)
  const file = useFileLink(cap.data ? `file:${cap.data.fileId}` : null)
  if (!can("inventory.supplier_bill.create")) return <NoAccessPage title="Read a bill" permission="inventory.supplier_bill.create" />
  if (cap.error && !cap.data) return <PageError error={cap.error} onRetry={cap.reload} />
  if (!cap.data) return <PageLoading />
  const c = cap.data
  const d = c.draft
  const x = c.extracted
  const errors = c.checks.filter((k) => k.level === "error")
  const duplicate = c.checks.some((k) => k.key === "duplicate")
  const isPdf = file.link?.mime === "application/pdf"

  return (
    <>
      <PageHeader
        title={x ? `${x.billNumber ?? "Bill"} · ${x.supplierName ?? "Supplier"}` : "The bill could not be read"}
        description="Check what AI read. Nothing is saved until you save it in the bill form."
        actions={
          <>
            <Link href="/app/m/purchase" className={buttonVariants({ variant: "outline" })}>Back to bills</Link>
            {c.billId ? (
              <Link href={`/app/m/purchase/${c.billId}`} className={buttonVariants()}>Open the saved bill</Link>
            ) : d ? (
              <Link href={`/app/m/purchase/new?kind=purchase_bill&capture=${c.id}`} className={buttonVariants({ variant: duplicate ? "outline" : "default" })}>
                <Sparkles /> {duplicate ? "Open anyway" : "Open in bill form"}
              </Link>
            ) : null}
          </>
        }
      />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section className="ui-surface overflow-hidden xl:sticky xl:top-20">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3 text-sm font-semibold">
            <span className="flex items-center gap-2"><FileText className="size-4 text-primary" /> The bill</span>
            {file.link && <a href={file.link.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open full size <ExternalLink className="size-3" /></a>}
          </div>
          <div className="grid max-h-[75vh] min-h-72 place-items-center overflow-auto bg-muted/40 p-3">
            {!file.link ? (
              <span className="text-sm text-muted-foreground">{file.loading ? "Loading…" : "The file can't be shown."}</span>
            ) : isPdf ? (
              <iframe title="Supplier bill" src={file.link.url} className="h-[70vh] w-full rounded-lg border bg-background" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- a signed link to the business's own file
              <img src={file.link.url} alt="Supplier bill" className="max-w-full rounded-lg border bg-background" />
            )}
          </div>
        </section>

        <div className="grid min-w-0 gap-5">
          {c.status === "failed" ? (
            <section className="ui-surface p-5 text-sm">
              <p className="font-semibold">AI could not read this bill.</p>
              <p className="text-muted-foreground">{c.error ?? "Try a sharper photo, taken straight from above in good light."}</p>
            </section>
          ) : (
            <>
              <section className="ui-surface grid gap-2 p-5">
                <h2 className="text-base font-semibold">Checks</h2>
                {c.checks.length === 0 && <p className="text-sm text-muted-foreground">Nothing to check.</p>}
                {c.checks.map((k: CaptureCheck) => {
                  const Icon = ICON[k.level]
                  return (
                    <p key={k.key} className="flex items-start gap-2 text-sm">
                      <Icon className={cn("mt-0.5 size-4 shrink-0", TONE[k.level])} aria-label={k.level} /> {k.message}
                    </p>
                  )
                })}
                {errors.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Red items need fixing in the bill form before you save.</p>}
              </section>

              {d && (
                <section className="ui-surface grid gap-3 p-5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold">Supplier</h2>
                    {d.contactId ? <span className="rounded-full border border-success-border/50 px-2 py-0.5 text-xs font-medium text-success ">Matched in your suppliers</span> : <span className="rounded-full border border-warning-border/60 px-2 py-0.5 text-xs font-medium text-warning ">New supplier</span>}
                  </div>
                  {d.contactId ? (
                    <p><b>{d.matchedSupplier}</b>{x?.supplierGstin ? ` · ${x.supplierGstin}` : ""}</p>
                  ) : (
                    <p className="text-muted-foreground">
                      Not in your suppliers yet: <b className="text-foreground">{d.newSupplier?.name ?? "unknown name"}</b>{d.newSupplier?.gstin ? ` · ${d.newSupplier.gstin}` : ""}. In the bill form, type the name in Supplier and choose “Add”.
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    Bill <b className="text-foreground">{d.supplierRef ?? "—"}</b> · dated {day(d.supplierDate)}{d.dueDate ? ` · due ${day(d.dueDate)}` : ""}{x?.total != null ? ` · total ₹${x.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : ""}
                  </p>
                </section>
              )}

              {d && (
                <section className="ui-surface overflow-hidden">
                  <h2 className="border-b px-5 py-3 font-semibold">Lines</h2>
                  <div className="overflow-x-auto">
                    <Table className="min-w-[480px] text-sm">
                      <TableHeader className="bg-muted/50 text-left text-xs text-muted-foreground">
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="py-2.5 pr-3 pl-5 font-semibold">On the bill → your item</TableHead>
                          <TableHead className="px-2 font-semibold">HSN</TableHead>
                          <TableHead className="px-2 text-right font-semibold">Qty</TableHead>
                          <TableHead className="px-2 text-right font-semibold">Rate</TableHead>
                          <TableHead className="pr-5 pl-2 text-right font-semibold">GST</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {d.lines.map((l, i) => (
                          <TableRow key={i} className="border-t">
                            <TableCell className="py-2.5 pr-3 pl-5 whitespace-normal">
                              <span className="block">{l.description}</span>
                              {l.matchedItem ? <span className="mt-1 inline-flex rounded-full bg-success-solid/10 px-2 py-0.5 text-xs font-medium text-success ">Matched: {l.matchedItem}</span> : <span className="mt-1 block text-xs text-warning ">New item, pick it in the form</span>}
                            </TableCell>
                            <TableCell className="px-2 font-mono text-xs">{l.hsnSac ?? "—"}</TableCell>
                            <TableCell className="px-2 text-right tabular-nums">{l.quantity}</TableCell>
                            <TableCell className="px-2 text-right tabular-nums">{formatPaise(l.unitPricePaise)}</TableCell>
                            <TableCell className="pr-5 pl-2 text-right tabular-nums">{l.gstRateBp / 100}%</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="border-t px-5 py-2.5 text-xs text-muted-foreground">Made with AI — check before saving. The bill file is attached to the form for your GST input credit.</p>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}
