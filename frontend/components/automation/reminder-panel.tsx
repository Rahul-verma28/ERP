"use client"

import * as React from "react"
import { toast } from "sonner"
import { Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, NativeSelect } from "@/components/form"
import { Segmented } from "@/components/settings-parts"
import { SidePanel } from "@/components/side-panel"
import { AiTextHelp } from "@/components/ai/ai-text-help"
import { hourText, type ReminderChannel, type ReminderPreview, type ReminderRow, type ReminderSettings } from "@/lib/automation"
import { ApiError, api, errorMessage } from "@/lib/api"
import { useDirty } from "@/lib/use-dirty"

// One reminder's settings (wireframe 2): when, how, and what it says, with a live preview filled
// in for a real customer and a test sent to yourself. Only the boxes this reminder needs show.

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6)
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
type TextKey = "subject" | "message" | "smsText"

export function ReminderPanel({ row, sms, me, roles, canEdit, onClose, onSaved }: {
  row: ReminderRow
  sms: boolean
  me: string
  roles: { id: string; name: string }[]
  canEdit: boolean
  onClose: () => void
  onSaved: () => void | Promise<void>
}) {
  const [s, setS] = React.useState<ReminderSettings>(row.settings)
  const { dirty } = useDirty(s)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [saving, setSaving] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [preview, setPreview] = React.useState<ReminderPreview | null>(null)
  const [lastText, setLastText] = React.useState<TextKey>("message")
  const has = (f: ReminderRow["fields"][number]) => row.fields.includes(f)
  const channel: ReminderChannel = s.channel ?? "email"
  const email = channel !== "sms"
  const smsOn = channel === "sms" || channel === "both"
  const set = (patch: Partial<ReminderSettings>) => {
    setS((x) => ({ ...x, ...patch }))
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))))
  }

  // Live preview for a recent real record, a moment after typing stops
  React.useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      api.post<ReminderPreview>(`/automation/reminders/${row.key}/preview`, { settings: s }).then((p) => live && setPreview(p)).catch(() => undefined)
    }, 600)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [row.key, s])

  /** Put {Word} where the cursor is in the box last typed in */
  const insert = (word: string) => {
    const key: TextKey = !email ? "smsText" : !smsOn && lastText === "smsText" ? "message" : lastText
    const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-box="${key}"]`)
    const value = s[key] ?? ""
    const at = el?.selectionStart ?? value.length
    const token = `{${word}}`
    set({ [key]: value.slice(0, at) + token + value.slice(el?.selectionEnd ?? at) })
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    })
  }

  const fail = (e: unknown) => {
    const fields = e instanceof ApiError ? (e.details?.fields as Record<string, string> | undefined) : undefined
    if (fields) setErrors(fields)
    toast.error(errorMessage(e))
  }

  const save = async () => {
    setSaving(true)
    try {
      await api.put(`/automation/reminders/${row.key}`, { on: true, settings: s })
      toast.success(row.on ? "Saved" : `On: ${row.title}`)
      await onSaved()
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }

  const test = async () => {
    setTesting(true)
    try {
      const out = await api.post<{ sentTo: string }>(`/automation/reminders/${row.key}/test`, { settings: s })
      toast.success(`Test sent to ${out.sentTo}`)
    } catch (e) {
      fail(e)
    } finally {
      setTesting(false)
    }
  }

  const textBox = (key: TextKey) => ({
    "data-box": key,
    value: s[key] ?? "",
    disabled: !canEdit,
    onFocus: () => setLastText(key),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [key]: e.target.value }),
  })

  return (
    <SidePanel open onOpenChange={(o) => !o && onClose()} eyebrow={row.on ? "On" : "Off"} title={row.title}>
      <div className="grid gap-5 px-5 py-4">
        <p className="-mt-1 text-sm text-muted-foreground">{row.description}</p>

        {(has("days") || has("hour") || has("weekday")) && (
          <div className="grid grid-cols-2 gap-3">
            {has("days") && (
              <Field label={row.daysLabel ?? "How many days?"} error={errors.days} hint={row.daysWord === "after" ? "Counted from the due date" : "0 = on the day itself"} className="col-span-2 sm:col-span-1">
                <Input type="number" inputMode="numeric" min={0} max={30} placeholder="e.g. 3" value={s.days ?? ""} disabled={!canEdit} onChange={(e) => set({ days: e.target.value === "" ? undefined : Math.max(0, Math.min(30, Number(e.target.value))) })} />
              </Field>
            )}
            {has("weekday") && (
              <Field label="On which day?" hint="Every week">
                <NativeSelect value={String(s.weekday ?? 1)} disabled={!canEdit} onChange={(e) => set({ weekday: Number(e.target.value) })}>
                  {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
                </NativeSelect>
              </Field>
            )}
            {has("hour") && (
              <Field label="At what time?" hint="India time">
                <NativeSelect value={String(s.hour ?? 9)} disabled={!canEdit} onChange={(e) => set({ hour: Number(e.target.value) })}>
                  {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
                </NativeSelect>
              </Field>
            )}
          </div>
        )}

        {has("to") && (
          <Field label="Who gets it?" hint="Everyone in a role gets it, if their role can see this list">
            <NativeSelect value={s.to ?? "me"} disabled={!canEdit} onChange={(e) => set({ to: e.target.value })}>
              <option value="me">{row.ownerName && row.ownerName !== me ? row.ownerName : `You (${me})`}</option>
              {roles.map((r) => <option key={r.id} value={r.id}>Everyone who is {r.name}</option>)}
            </NativeSelect>
          </Field>
        )}

        {has("role") && (
          <Field label="Which team takes turns?" error={errors.roleId} hint="Each new lead goes to the next active person in this role">
            <NativeSelect value={s.roleId ?? ""} disabled={!canEdit} onChange={(e) => set({ roleId: e.target.value || undefined })}>
              <option value="">Choose a role</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </NativeSelect>
          </Field>
        )}

        {has("channel") && (
          <Field label="Send by" error={errors.channel} hint={sms ? "Uses the customer's email or mobile from their record. Customers without one are skipped and shown in “See what was sent”." : "SMS is not set up for your business yet, so reminders go by email."}>
            <Segmented label="Send by" value={channel} disabled={!canEdit} onChange={(v) => set({ channel: v })} options={sms ? [["email", "Email"], ["sms", "SMS"], ["both", "Email and SMS"]] : [["email", "Email"]]} />
          </Field>
        )}

        {has("message") && (
          <>
            {email && (
              <>
                <Field label="Email subject" required error={errors.subject} count={[s.subject?.length ?? 0, 150]}>
                  <Input placeholder="e.g. Invoice {Invoice no.} is due soon" maxLength={150} {...textBox("subject")} />
                </Field>
                <Field label="Email message" required error={errors.message} hint="Click a word below to add it. It is filled in for each customer.">
                  <Textarea rows={7} placeholder="Write the message your customer will get" maxLength={3000} {...textBox("message")} />
                </Field>
                {canEdit && <AiTextHelp value={s.message ?? ""} onChange={(message) => set({ message })} channel="email" />}
              </>
            )}
            {smsOn && (
              <>
                <Field label="DLT template ID" required error={errors.dltTemplateId} hint="From your DLT portal (TRAI rule). SMS without an approved template are blocked by operators.">
                  <Input inputMode="numeric" placeholder="e.g. 1107161234567890123" maxLength={25} value={s.dltTemplateId ?? ""} disabled={!canEdit} onChange={(e) => set({ dltTemplateId: e.target.value.replace(/\D/g, "") })} />
                </Field>
                <Field label="SMS text" required error={errors.smsText} hint="Must match your approved DLT template word for word" count={[s.smsText?.length ?? 0, 320]}>
                  <Textarea rows={3} placeholder="Dear {Customer name}, …" maxLength={320} {...textBox("smsText")} />
                </Field>
              </>
            )}
            <div className="flex flex-wrap gap-1.5" aria-label="Words you can add">
              {row.words.map((w) => (
                <button key={w} type="button" disabled={!canEdit} onClick={() => insert(w)} className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:opacity-50">
                  + {w}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="grid gap-2 rounded-xl border bg-muted/40 p-3.5 text-sm">
          <p className="text-xs font-semibold text-muted-foreground">
            {preview?.record ? `Preview, using ${preview.record}` : "Preview"}
          </p>
          {!preview ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : !preview.messages.length ? (
            <p className="text-xs text-muted-foreground">Nothing to show yet. Once you have a record of this kind, it appears here.</p>
          ) : (
            preview.messages.map((m, i) => (
              <div key={i} className="grid gap-1">
                <span className="text-[11px] text-muted-foreground">{m.kind === "sms" ? "SMS" : m.kind === "email" ? "Email" : m.kind === "report" ? "List" : "Alert in the app"} to {m.to ?? "—"}</span>
                <p className="whitespace-pre-wrap">{m.text}</p>
              </div>
            ))
          )}
        </div>

        {canEdit && (
          <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center justify-between gap-2 border-t bg-card px-5 py-3">
            <Button variant="outline" size="sm" onClick={() => void test()} disabled={testing}>
              {testing ? <Loader2 className="animate-spin" /> : <Send />} Send a test to me
            </Button>
            <span className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
              <Button size="sm" onClick={() => void save()} disabled={saving || (row.on && !dirty)} title={row.on && !dirty ? "Change something to save" : undefined}>
                {saving && <Loader2 className="animate-spin" />} {row.on ? "Save" : "Save and switch on"}
              </Button>
            </span>
          </div>
        )}
      </div>
    </SidePanel>
  )
}
