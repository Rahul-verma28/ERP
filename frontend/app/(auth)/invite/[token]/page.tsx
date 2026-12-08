"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CheckCircle2, Link2Off, Loader2, Mail, User, Users } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { IconInput, PasswordInput, PasswordStrength, passwordChecks } from "@/components/ui/input-group"
import { Input } from "@/components/ui/input"
import { Field, FormError } from "@/components/form"
import { OtpInput } from "@/components/onboarding"
import { AuthLoading, AuthMessage, AuthTitle, authButton } from "@/components/auth/auth-shell"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useApi } from "@/lib/use-api"
import { email as emailRule, mobileIN, password as passwordRule, personName } from "@contracts/validation"

// A team member's invitation to a business. Someone new gives their details, checks their mobile
// with a code and chooses a password; someone who already has an AHEAD login types that password.

interface Preview {
  tenantName: string
  roleName: string
  name: string | null
  email: string | null
  mobile: string | null
  hasAccount: boolean
}

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = React.use(params)
  const preview = useApi<Preview>(`/invitations/${token}`)

  if (preview.loading) return <AuthLoading label="Opening your invitation…" />
  if (!preview.data) {
    // A wrong or cut-off link fails the server's format check; say what it means, not "fields are invalid"
    const message = preview.error instanceof ApiError && preview.error.code !== "VALIDATION_FAILED" ? preview.error.message : "This invitation link is not complete or has a mistake."
    return (
      <AuthMessage
        tone="danger"
        icon={<Link2Off />}
        title="This invitation doesn't work"
        text={`${message} Ask the person who invited you to send a new one.`}
        action={<Link href="/login" className={buttonVariants({ size: "lg", className: authButton })}>Go to sign in</Link>}
        note="Already joined? Sign in with your email or mobile."
      />
    )
  }
  return <InviteForm token={token} p={preview.data} />
}

type Step = "details" | "code" | "password"

function InviteForm({ token, p }: { token: string; p: Preview }) {
  const router = useRouter()
  const { signIn } = useAuth()
  const [step, setStep] = React.useState<Step>(p.hasAccount ? "password" : "details")
  const [name, setName] = React.useState(p.name ?? "")
  const [email, setEmail] = React.useState(p.email ?? "")
  const [mobile, setMobile] = React.useState(p.mobile ?? "")
  const [otp, setOtp] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [tried, setTried] = React.useState(false)
  const [fields, setFields] = React.useState<Record<string, string>>({})
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [wait, setWait] = React.useState(0)

  React.useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  const digits = mobile.replace(/\D/g, "").slice(-10)
  const local: Record<string, string | null> =
    step === "details"
      ? { name: personName(name), email: email.trim() ? emailRule(email) : "Enter your email", mobile: digits ? mobileIN(digits) : "Enter your mobile number" }
      : step === "password"
        ? { password: password ? (p.hasAccount ? null : passwordRule(password)) : p.hasAccount ? "Enter your password" : "Choose a password" }
        : {}
  const err = (k: string) => fields[k] ?? (tried ? local[k] : null) ?? null

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setFields({})
    try {
      await fn()
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setFields(e.fields)
      else setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const sendCode = () =>
    run(async () => {
      await api.post("/auth/otp/send", { target: digits, purpose: "invite" })
      setOtp("")
      setWait(30)
      setTried(false)
      setStep("code")
    })

  const checkCode = (code = otp) =>
    run(async () => {
      if (!/^\d{6}$/.test(code)) return setFields({ code: "Enter the 6-digit code" })
      try {
        await api.post("/auth/otp/check", { target: digits, purpose: "invite", code })
      } catch (e) {
        setOtp("")
        throw e
      }
      setTried(false)
      setStep("password")
    })

  const accept = () =>
    run(async () => {
      try {
        await api.post(`/invitations/${token}/accept`, p.hasAccount ? { password } : { name: name.trim(), email: email.trim() || undefined, mobile: digits || undefined, otp, password })
      } catch (e) {
        // The code ran out before the password was chosen: check a new one
        if (e instanceof ApiError && e.code === "OTP_INVALID") {
          setOtp("")
          setStep("code")
        }
        throw e
      }
      const login = await api.post<{ accessToken: string }>("/auth/login", { identifier: p.email || email.trim() || digits, password })
      await signIn(login.accessToken)
      router.replace("/app")
    })

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (step === "code") return void checkCode()
    if (Object.values(local).some(Boolean)) return
    void (step === "details" ? sendCode() : accept())
  }

  const joining = (
    <div className="mb-6 flex items-center gap-3 rounded-2xl border bg-card p-3.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">{p.tenantName.slice(0, 1).toUpperCase()}</span>
      <span className="grid min-w-0">
        <span className="truncate text-sm font-semibold">{p.tenantName}</span>
        <span className="text-xs text-muted-foreground">You&apos;re joining as <b className="font-semibold text-foreground">{p.roleName}</b></span>
      </span>
      <Users className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
    </div>
  )

  return (
    <form onSubmit={submit} className="grid" noValidate>
      <AuthTitle
        title={step === "code" ? "Check your phone" : p.hasAccount ? "Accept your invitation" : step === "password" ? "Choose a password" : "Join your team"}
        subtitle={
          step === "code" ? <>We sent a 6-digit code by SMS to <b className="text-foreground">+91 {digits.replace(/(\d{5})(\d{5})/, "$1 $2")}</b>.</>
          : p.hasAccount ? "You already have an AHEAD login. Type its password to join this business."
          : step === "password" ? "You'll use it with your email or mobile to sign in."
          : "Check your details. We'll send a code to your mobile."
        }
      />
      {joining}
      <div className="grid gap-4">
        {step === "details" && (
          <>
            <Field label="Your name" error={err("name")} required>
              <IconInput icon={User} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" autoFocus={!p.name} placeholder="e.g. Asha Rao" aria-invalid={!!err("name")} />
            </Field>
            <Field label="Work email" error={err("email")} required hint={p.email ? "Set by the person who invited you" : undefined}>
              <IconInput icon={Mail} type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!p.email} autoComplete="email" placeholder="you@business.com" aria-invalid={!!err("email")} />
            </Field>
            <Field label="Mobile number" error={err("mobile")} required hint={p.mobile ? "Set by the person who invited you" : undefined}>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-0 grid w-12 place-items-center border-r text-sm text-muted-foreground">+91</span>
                <Input mask="mobile" value={mobile} onChange={(e) => setMobile(e.target.value)} disabled={!!p.mobile} inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" className="pl-14" aria-invalid={!!err("mobile")} />
              </div>
            </Field>
          </>
        )}

        {step === "code" && (
          <div className="grid gap-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">6-digit code</span>
              {!p.mobile && <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => { setStep("details"); setFields({}) }}>Change number</button>}
            </div>
            <OtpInput size="fill" value={otp} onChange={(v) => { setOtp(v); setFields({}) }} onComplete={(c) => void checkCode(c)} invalid={!!fields.code} disabled={busy} />
            {fields.code && <p className="text-xs text-destructive">{fields.code}</p>}
            <p className="text-xs text-muted-foreground">
              {wait > 0 ? `Send again in 0:${String(wait).padStart(2, "0")}` : <button type="button" className="font-medium text-primary hover:underline" onClick={() => void sendCode()} disabled={busy}>Send the code again</button>}
            </p>
          </div>
        )}

        {step === "password" && (
          <>
            {!p.hasAccount && (
              <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden /> Mobile verified
              </p>
            )}
            <Field label={p.hasAccount ? "Your AHEAD password" : "Create a password"} error={err("password")}>
              <PasswordInput autoComplete={p.hasAccount ? "current-password" : "new-password"} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} placeholder={p.hasAccount ? "Your password" : "At least 8 characters"} aria-invalid={!!err("password")} />
            </Field>
            {!p.hasAccount && <PasswordStrength value={password} checks={passwordChecks(password)} />}
            {p.hasAccount && <Link href="/forgot-password" className="-mt-2 justify-self-end text-[13px] font-medium text-primary hover:underline">Forgot password?</Link>}
          </>
        )}

        <FormError message={error} />
        <Button type="submit" size="lg" className={authButton} disabled={busy || (step === "code" && otp.length !== 6)}>
          {busy && <Loader2 className="animate-spin" />}
          {busy ? "Please wait…" : step === "details" ? "Send code" : step === "code" ? "Verify mobile" : `Join ${p.tenantName}`}
        </Button>
      </div>
    </form>
  )
}
