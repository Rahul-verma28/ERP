"use client"

import * as React from "react"
import { toast } from "sonner"
import { Copy, Loader2, Mail, MessageCircle, RotateCcw, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, NativeSelect } from "@/components/form"
import { Segmented } from "@/components/settings-parts"
import { SidePanel } from "@/components/side-panel"
import type { AskStatus, WritePurpose, WriteRequest, WriteResult } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useApi } from "@/lib/use-api"

// Writing help from a record (wireframe 3): a button on an invoice or quotation opens a panel with
// a draft already written from the record. Tone, language and email / WhatsApp are the only
// choices. The person edits it, then copies it or opens it in email or WhatsApp; AHEAD never
// sends it by itself.

type Tone = NonNullable<WriteRequest["tone"]>
type Lang = NonNullable<WriteRequest["language"]>
type For = "email" | "sms"

const TITLE: Partial<Record<WritePurpose, string>> = {
  payment_reminder: "Payment reminder",
  payment_thanks: "Thank-you for payment",
  quote_followup: "Quotation follow-up",
}

/** Writing help is on for this business and this person may use it */
export function useWritingOn() {
  const { can, me } = useAuth()
  const allowed = can("ai.assistant.view") && me?.modules?.ai?.status !== "inactive"
  const status = useApi<AskStatus>(allowed ? "/ai/status" : null)
  return !!status.data?.writing
}

export function WriteWithAi({ purpose, recordId, label, to, link }: {
  purpose: "payment_reminder" | "payment_thanks" | "quote_followup"
  recordId: string
  label: string
  /** The customer's email and mobile, for "Open in email / WhatsApp" */
  to: { email?: string | null; phone?: string | null }
  /** A link to view the record, added under the message */
  link?: string | null
}) {
  const on = useWritingOn()
  const [open, setOpen] = React.useState(false)
  if (!on) return null
  return (
    <>
      <Button variant="outline" className="border-primary/40 text-primary hover:text-primary" onClick={() => setOpen(true)}>
        <Sparkles /> {label}
      </Button>
      {open && <WritePanel purpose={purpose} recordId={recordId} to={to} link={link} onClose={() => setOpen(false)} />}
    </>
  )
}

function WritePanel({ purpose, recordId, to, link, onClose }: { purpose: WritePurpose; recordId: string; to: { email?: string | null; phone?: string | null }; link?: string | null; onClose: () => void }) {
  const [tone, setTone] = React.useState<Tone>(purpose === "payment_thanks" ? "friendly" : "polite")
  const [language, setLanguage] = React.useState<Lang>("english")
  const [channel, setChannel] = React.useState<For>(to.email || !to.phone ? "email" : "sms")
  const [subject, setSubject] = React.useState("")
  const [message, setMessage] = React.useState("")
  const [busy, setBusy] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  // The choices the draft on screen was written with
  const [madeWith, setMadeWith] = React.useState<string | null>(null)
  const choices = `${tone}|${language}|${channel}`

  const write = React.useCallback(async (opts: { tone: Tone; language: Lang; channel: For }) => {
    setBusy(true)
    setError(null)
    try {
      const out = await api.post<WriteResult>("/ai/write", { purpose, recordId, ...opts })
      setSubject(out.subject ?? "")
      setMessage(out.message)
      setMadeWith(`${opts.tone}|${opts.language}|${opts.channel}`)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }, [purpose, recordId])

  // The draft is ready the moment the panel opens
  const first = React.useRef({ tone, language, channel })
  React.useEffect(() => {
    void write(first.current)
  }, [write])

  const full = link ? `${message}\n\n${purpose === "quote_followup" ? "View quotation" : "View invoice"}: ${link}` : message
  const phone = (to.phone ?? "").replace(/\D/g, "").replace(/^(\d{10})$/, "91$1")
  const stale = !!madeWith && madeWith !== choices

  return (
    <SidePanel open onOpenChange={(o) => !o && onClose()} eyebrow="Write with AI" title={TITLE[purpose] ?? "Write with AI"}>
      <div className="grid gap-5 px-5 py-4">
        <Field label="Tone">
          <Segmented label="Tone" value={tone} onChange={setTone} options={[["polite", "Polite"], ["friendly", "Friendly"], ["firm", "Firm"]]} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Language">
            <NativeSelect value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
              <option value="english">English</option>
              <option value="hinglish">Hinglish</option>
              <option value="hindi">Hindi</option>
            </NativeSelect>
          </Field>
          <Field label="For">
            <NativeSelect value={channel} onChange={(e) => setChannel(e.target.value as For)}>
              <option value="email">Email</option>
              <option value="sms">WhatsApp / SMS</option>
            </NativeSelect>
          </Field>
        </div>
        {stale && !busy && (
          <p className="flex items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 py-2 text-xs">
            Changed your choices? Write it again to use them.
            <Button size="sm" variant="outline" onClick={() => void write({ tone, language, channel })}><RotateCcw /> Write again</Button>
          </p>
        )}

        {busy ? (
          <div className="grid gap-2 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            <Loader2 className="mx-auto size-5 animate-spin text-primary" /> Writing from the record…
          </div>
        ) : error ? (
          <div className="grid gap-2 rounded-xl border border-destructive/40 p-4 text-sm">
            <p>{error}</p>
            <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void write({ tone, language, channel })}>Try again</Button>
          </div>
        ) : (
          <>
            {madeWith?.endsWith("|email") && (
              <Field label="Subject" count={[subject.length, 150]}>
                <Input value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} />
              </Field>
            )}
            <Field label="Message" hint="Written from this record. Change anything you like." count={madeWith?.endsWith("|sms") ? [message.length, 320] : undefined}>
              <Textarea rows={madeWith?.endsWith("|sms") ? 5 : 10} value={message} maxLength={3000} onChange={(e) => setMessage(e.target.value)} />
            </Field>
            {link && <p className="-mt-3 text-xs text-muted-foreground">The link to view it is added below the message.</p>}
          </>
        )}

        <div className="sticky bottom-0 -mx-5 grid gap-2 border-t bg-card px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="link" size="sm" className="h-auto px-0" disabled={busy} onClick={() => void write({ tone, language, channel })}><RotateCcw /> Write again</Button>
            <span className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy || !message} onClick={() => void navigator.clipboard.writeText(subject && madeWith?.endsWith("|email") ? `${subject}\n\n${full}` : full).then(() => toast.success("Copied"))}><Copy /> Copy</Button>
              {madeWith?.endsWith("|email") ? (
                <Button size="sm" disabled={busy || !message || !to.email} title={!to.email ? "No email on this customer" : undefined} onClick={() => window.open(`mailto:${to.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(full)}`)}><Mail /> Open in email</Button>
              ) : (
                <Button size="sm" disabled={busy || !message || !phone} title={!phone ? "No mobile on this customer" : undefined} onClick={() => window.open(`https://wa.me/${phone}?text=${encodeURIComponent(full)}`, "_blank", "noopener")}><MessageCircle /> Open in WhatsApp</Button>
              )}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground">About 1 credit · Nothing is sent from here · Check before sending</p>
        </div>
      </div>
    </SidePanel>
  )
}
