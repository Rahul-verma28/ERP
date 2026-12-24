"use client"

import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Building2, Check, Loader2, MailCheck, PhoneCall, Send, UserRoundPlus } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FormError } from "@/components/form"
import { StateSelect } from "@/components/search-select"
import { AuthShell, AuthTitle, authButton } from "@/components/auth/auth-shell"
import { api, ApiError, errorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { email as emailRule, gstin as gstinRule, gstinStateMismatch, mobileIN, personName } from "@contracts/validation"

// Become a vendor or partner. This page is the only place to apply; the ERP checks the form and
// passes it to the Console (signed), where AHEAD reviews it. A vendor brings businesses and earns
// on them; a partner resells AHEAD to its own clients and is billed monthly. If approved, the
// person gets a link by email to set their Console password. ?type=partner opens the partner choice.

type Kind = "vendor" | "partner"
const KINDS: Record<Kind, { title: string; line: string; points: string[]; icon: typeof Building2 }> = {
  vendor: { title: "Vendor", line: "Refer businesses to AHEAD", points: ["Your own link and code", "AHEAD bills the business", "You earn on each one"], icon: UserRoundPlus },
  partner: { title: "Partner", line: "Sell AHEAD to your clients", points: ["You look after your clients", "One monthly bill from AHEAD", "At a partner discount"], icon: Building2 },
}

type Form = { name: string; company: string; email: string; mobile: string; city: string; stateCode: string; gstin: string; message: string; website: string }
const EMPTY: Form = { name: "", company: "", email: "", mobile: "", city: "", stateCode: "", gstin: "", message: "", website: "" }
const digits = (m: string) => m.replace(/\D/g, "").slice(-10)
const showMobile = (m: string) => `+91 ${digits(m).replace(/(\d{5})(\d{5})/, "$1 $2")}`

const check = (kind: Kind, f: Form): Record<string, string> =>
  Object.fromEntries(
    Object.entries({
      name: !f.name.trim() ? "Enter your name" : personName(f.name),
      company: kind === "partner" && !f.company.trim() ? "Enter your company name" : null,
      email: !f.email.trim() ? "Enter your email" : emailRule(f.email),
      mobile: !f.mobile ? "Enter your mobile number" : mobileIN(digits(f.mobile)),
      gstin: kind === "partner" && f.gstin ? (gstinRule(f.gstin) ?? gstinStateMismatch(f.gstin, f.stateCode)) : null,
    }).filter(([, v]) => v)
  ) as Record<string, string>

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4">
      <legend className="mb-3 flex w-full items-center gap-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
        <span className="h-px flex-1 bg-border" />
      </legend>
      {children}
    </fieldset>
  )
}

export default function PartnersPage() {
  return (
    // No sign-in link here: the Console's address goes only to approved people, in their invite email
    <AuthShell variant="partner" wide>
      <React.Suspense>
        <Apply />
      </React.Suspense>
    </AuthShell>
  )
}

function Apply() {
  const params = useSearchParams()
  const [kind, setKind] = React.useState<Kind>(params.get("type") === "partner" ? "partner" : "vendor")
  const [f, setF] = React.useState<Form>(EMPTY)
  const [tried, setTried] = React.useState(false)
  const [serverErrors, setServerErrors] = React.useState<Record<string, string>>({})
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [sent, setSent] = React.useState<{ form: Form; kind: Kind } | null>(null)

  // Once the person has tried to send, mistakes show and clear as they type
  const errors = { ...(tried ? check(kind, f) : {}), ...serverErrors }
  const set = (k: keyof Form) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }))
    setServerErrors((x) => (k in x ? Object.fromEntries(Object.entries(x).filter(([key]) => key !== k)) : x))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setTried(true)
    setError(null)
    if (Object.keys(check(kind, f)).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>("form [aria-invalid=true]")?.focus())
      return
    }
    setBusy(true)
    try {
      await api.post("/public/partner-applications", {
        kind,
        name: f.name.trim(),
        company: f.company.trim(),
        email: f.email.trim(),
        mobile: digits(f.mobile),
        city: f.city.trim(),
        stateCode: f.stateCode,
        gstin: kind === "partner" ? f.gstin : "",
        message: f.message.trim(),
        website: f.website,
      })
      setSent({ form: f, kind })
    } catch (x) {
      if (x instanceof ApiError && Object.keys(x.fields).length) {
        setServerErrors(x.fields)
        setError("Please check the highlighted fields.")
      } else setError(errorMessage(x))
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    const next = [
      [MailCheck, "Email sent", `A note is on its way to ${sent.form.email.trim()}.`],
      [PhoneCall, "We call you", `Within two working days, on ${showMobile(sent.form.mobile)}.`],
      [Check, "Your login", sent.kind === "partner" ? "After we see your PAN and GST certificate, you get a link to set your password." : "Once approved, you get a link by email to set your password."],
    ] as const
    return (
      <div className="mx-auto max-w-[420px]">
        <AuthTitle tone="success" icon={<Check strokeWidth={3} />} title="Application sent" subtitle={`Thank you, ${sent.form.name.trim().split(" ")[0]}. Here is what happens next.`} />
        <ol className="grid gap-3">
          {next.map(([Icon, title, text]) => (
            <li key={title} className="flex gap-3 rounded-2xl border bg-card p-3.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="size-4" /></span>
              <span className="grid gap-0.5">
                <span className="text-sm font-semibold">{title}</span>
                <span className="text-sm leading-relaxed text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ol>
        <Link href="/" className={buttonVariants({ variant: "outline", size: "lg", className: "mt-7 h-11 w-full" })}>Back to home</Link>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="grid" noValidate>
      <AuthTitle title="Work with AHEAD" subtitle="Tell us a little about you. AHEAD reviews every application and calls you back." />
      <div className="grid gap-8">
        <fieldset>
          <legend className="sr-only">I want to become a</legend>
          <div className="grid grid-cols-2 gap-3">
            {(Object.keys(KINDS) as Kind[]).map((k) => {
              const K = KINDS[k]
              const on = kind === k
              return (
                <label key={k} className={cn("relative grid cursor-pointer content-start gap-3 rounded-2xl border bg-card p-3.5 transition-all sm:p-4", on ? "border-primary shadow-[0_0_0_3px] shadow-primary/15" : "hover:border-primary/40")}>
                  <input type="radio" name="kind" value={k} checked={on} onChange={() => { setKind(k); setServerErrors({}) }} className="sr-only" />
                  <span className={cn("absolute top-3.5 right-3.5 grid size-5 place-items-center rounded-full border-[1.5px]", on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40")}>
                    {on && <Check className="size-3" strokeWidth={3} />}
                  </span>
                  <span className={cn("grid size-10 place-items-center rounded-xl", on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                    <K.icon className="size-5" />
                  </span>
                  <span className="grid gap-0.5">
                    <span className="font-semibold">{K.title}</span>
                    <span className="text-sm text-muted-foreground">{K.line}</span>
                  </span>
                  <ul className="hidden gap-1 border-t pt-3 sm:grid">
                    {K.points.map((p) => (
                      <li key={p} className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Check className={cn("size-3.5 shrink-0", on ? "text-primary" : "text-muted-foreground/60")} /> {p}
                      </li>
                    ))}
                  </ul>
                </label>
              )
            })}
          </div>
        </fieldset>

        <Section title="About you">
          <Field label="Your name" error={errors.name} required>
            <Input mask="name" value={f.name} onChange={(e) => set("name")(e.target.value)} autoComplete="name" placeholder="e.g. Ravi Sharma" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Mobile" error={errors.mobile} required>
              <div className="flex gap-2">
                <span className="grid h-11 w-14 shrink-0 place-items-center rounded-3xl bg-muted text-sm text-muted-foreground">+91</span>
                <Input aria-label="Mobile" mask="mobile" value={f.mobile} onChange={(e) => set("mobile")(e.target.value)} autoComplete="tel-national" inputMode="numeric" placeholder="98765 43210" aria-invalid={!!errors.mobile} />
              </div>
            </Field>
            <Field label="Email" error={errors.email} required>
              <Input mask="email" type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} autoComplete="email" placeholder="you@company.com" />
            </Field>
          </div>
        </Section>

        <Section title={kind === "partner" ? "Your company" : "Your work"}>
          <Field label={kind === "partner" ? "Company name" : "Company or shop name"} hint={kind === "vendor" ? "Leave empty if you work on your own" : undefined} error={errors.company} required={kind === "partner"}>
            <Input value={f.company} onChange={(e) => set("company")(e.target.value)} autoComplete="organization" placeholder={kind === "partner" ? "e.g. Sharma Tech Solutions" : "Optional"} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="City" error={errors.city}>
              <Input value={f.city} onChange={(e) => set("city")(e.target.value)} autoComplete="address-level2" placeholder="e.g. Jaipur" />
            </Field>
            <Field label="State" error={errors.stateCode}>
              <StateSelect value={f.stateCode} onChange={(v) => set("stateCode")(v)} />
            </Field>
          </div>
          {kind === "partner" && (
            <Field label="GSTIN" error={errors.gstin} hint="Optional. Put it if you want GST on your monthly AHEAD bill.">
              <Input mask="gstin" value={f.gstin} onChange={(e) => set("gstin")(e.target.value)} className="font-mono uppercase" placeholder="08ABCDE1234F1Z5" />
            </Field>
          )}
          <Field label="Anything we should know?" error={errors.message} count={[f.message.length, 1000]}>
            <Textarea value={f.message} onChange={(e) => set("message")(e.target.value)} maxLength={1000} rows={3} placeholder="Optional. e.g. the kind of businesses you work with, and roughly how many" />
          </Field>
        </Section>

        {/* Left empty by people; bots fill it */}
        <input type="text" name="website" value={f.website} onChange={(e) => set("website")(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="sr-only" />

        <div className="grid gap-4">
          <FormError message={error} />
          <Button type="submit" size="lg" className={authButton} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Send />} {busy ? "Sending…" : `Apply as a ${KINDS[kind].title.toLowerCase()}`}
          </Button>
          <p className="text-center text-xs leading-relaxed text-muted-foreground">
            By applying you agree to our <Link href="/terms" className="underline underline-offset-2 hover:text-foreground">terms</Link> and <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">privacy policy</Link>.
          </p>
        </div>
      </div>
    </form>
  )
}
