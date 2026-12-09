"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Loader2, Lock, Send, Sunrise } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Field, NativeSelect } from "@/components/form"
import { SidePanel } from "@/components/side-panel"
import type { DigestState } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { formatDate } from "@/lib/format"
import { useDirty } from "@/lib/use-dirty"
import { cn } from "@/lib/utils"

// Morning summary: a personal setting. Each person who uses Ask AHEAD can switch on their own
// daily email; it holds only what their role can see, and nobody else gets or sees it. A small
// row in the Ask AHEAD sidebar shows whether it is on; the settings open in a side panel.

const HOURS = [5, 6, 7, 8, 9, 10, 11]
const hourText = (h: number) => `${h}:00 AM`
const DOT = { watch: "bg-warning-solid", good: "bg-success-solid", info: "bg-muted-foreground/40" }

/** The sidebar row: "Morning summary · On, 8:00 AM" */
export function MorningSummaryButton() {
  const [data, setData] = React.useState<DigestState | null>(null)
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    let live = true
    api.get<DigestState>("/ai/digest").then((d) => live && setData(d)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  if (!data) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-primary/5">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", data.on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}><Sunrise className="size-4" /></span>
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold">Morning summary</span>
          <span className="block truncate text-xs text-muted-foreground">{data.on ? `On · every day at ${hourText(data.hour)}` : "Off · get a daily email"}</span>
        </span>
      </button>
      {open && <MorningSummaryPanel data={data} onClose={() => setOpen(false)} onChange={setData} />}
    </>
  )
}

function MorningSummaryPanel({ data, onClose, onChange }: { data: DigestState; onClose: () => void; onChange: (d: DigestState) => void }) {
  const [form, setForm] = React.useState({ on: data.on, hour: data.hour })
  const { dirty, reset } = useDirty(form)
  const [saving, setSaving] = React.useState(false)
  const [sending, setSending] = React.useState(false)

  const save = async () => {
    setSaving(true)
    try {
      const d = await api.put<DigestState>("/ai/digest", form)
      onChange(d)
      reset({ on: d.on, hour: d.hour })
      toast.success(d.on ? `Morning summary on, every day at ${hourText(d.hour)}` : "Morning summary off")
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const now = async () => {
    setSending(true)
    try {
      const d = await api.post<DigestState>("/ai/digest/now")
      onChange(d)
      toast.success(d.latest?.emailedTo ? `Sent to ${d.latest.emailedTo}` : "Today's summary is ready below")
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setSending(false)
    }
  }

  const latest = data.latest
  return (
    <SidePanel open onOpenChange={(o) => !o && onClose()} eyebrow="Just for you" title="Morning summary">
      <div className="grid gap-5 px-5 py-4">
        <p className="-mt-1 text-sm text-muted-foreground">A short email each morning with what needs your attention: money owed to you, stock running out, urgent complaints and your overdue tasks.</p>
        <p className="flex items-start gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-xs text-muted-foreground">
          <Lock className="mt-0.5 size-3.5 shrink-0" /> Only you get your summary. It uses only what your role can see, so a salesperson never sees the owner&apos;s figures.
        </p>

        <label className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3">
          <span>
            <span className="block text-sm font-semibold">Send me a morning summary</span>
            <span className="block text-xs text-muted-foreground">About 1 credit a day</span>
          </span>
          <Switch aria-label="Send me a morning summary" checked={form.on} onCheckedChange={(on) => setForm((f) => ({ ...f, on }))} />
        </label>

        {form.on && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Send at" hint="India time, every day">
              <NativeSelect value={String(form.hour)} onChange={(e) => setForm((f) => ({ ...f, hour: Number(e.target.value) }))}>
                {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </NativeSelect>
            </Field>
            <div className="grid content-start gap-1.5">
              <span className="text-sm font-medium">Send to</span>
              <p className="flex h-10 items-center truncate rounded-xl border bg-muted/40 px-3 text-sm text-muted-foreground">{data.email ?? "No email yet"}</p>
              <span className="text-xs text-muted-foreground">{data.email ? "Your account email" : <>Add one in <Link href="/app/account" className="text-primary underline">My account</Link></>}</span>
            </div>
          </div>
        )}

        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{latest ? `Latest · ${formatDate(latest.date)}` : "No summary yet"}</h3>
            <Button variant="outline" size="sm" onClick={() => void now()} disabled={sending}>
              {sending ? <Loader2 className="animate-spin" /> : <Send />} {latest ? "Send today's again" : "Send me one now"}
            </Button>
          </div>
          {latest ? (
            <div className="grid gap-3 rounded-xl border bg-muted/30 p-4 text-sm">
              <p className="whitespace-pre-wrap leading-relaxed">{latest.text}</p>
              <ul className="grid gap-1.5 border-t border-dashed pt-3">
                {latest.facts.map((f) => (
                  <li key={f.key}>
                    <Link href={f.link} onClick={onClose} className="flex items-start gap-2 text-xs text-muted-foreground hover:text-foreground">
                      <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", DOT[f.level])} /> {f.line}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-muted-foreground">{latest.byAi ? "Words by AI, numbers counted by AHEAD" : "Plain list, no AI used"}{latest.emailedTo ? ` · emailed to ${latest.emailedTo}` : ""}</p>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">Press “Send me one now” to see what it looks like.</p>
          )}
        </div>

        <div className="sticky bottom-0 -mx-5 flex justify-end gap-2 border-t bg-card px-5 py-3">
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
          <Button size="sm" onClick={() => void save()} disabled={!dirty || saving}>
            {saving && <Loader2 className="animate-spin" />} Save
          </Button>
        </div>
      </div>
    </SidePanel>
  )
}
