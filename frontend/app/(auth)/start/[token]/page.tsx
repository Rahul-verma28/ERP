"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CheckCircle2, Link2Off, Loader2, ShieldCheck, Smartphone } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { PasswordInput, PasswordStrength, passwordChecks } from "@/components/ui/input-group"
import { Field, FormError } from "@/components/form"
import { OtpInput } from "@/components/onboarding"
import { AuthLoading, AuthMessage, AuthTitle, authButton } from "@/components/auth/auth-shell"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useApi } from "@/lib/use-api"
import { password as passwordRule } from "@contracts/validation"

// The login link a business owner receives when AHEAD (or a partner) sets up their workspace. They
// verify their mobile, choose their own password and land in their workspace.

interface LinkInfo {
  kind: "client_owner"
  name: string
  email: string
  mobile: string
  businessName: string | null
  needsPassword: boolean
  expiresAt: string
}

const signInButton = <Link href="/login" className={buttonVariants({ size: "lg", className: authButton })}>Go to sign in</Link>

export default function StartPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = React.use(params)
  const info = useApi<LinkInfo>(`/auth/start/${token}`)

  if (info.loading) return <AuthLoading label="Opening your link…" />
  if (!info.data) {
    const e = info.error instanceof ApiError ? info.error : null
    if (e?.details?.used)
      return <AuthMessage tone="success" icon={<CheckCircle2 />} title="You're already set up" text="This link was used to set up your login. Sign in with your email or mobile." action={signInButton} />
    // A wrong or cut-off link fails the server's format check; say what it means, not "fields are invalid"
    const message = e && e.code !== "VALIDATION_FAILED" ? e.message : "This link is not complete or has a mistake."
    return (
      <AuthMessage
        tone="danger"
        icon={<Link2Off />}
        title="This link doesn't work"
        text={`${message} Open it again from your email, or ask the person who set up your business to send a new one.`}
        action={signInButton}
      />
    )
  }
  return <SetupForm token={token} info={info.data} />
}

type Step = "intro" | "code" | "password"

function SetupForm({ token, info }: { token: string; info: LinkInfo }) {
  const router = useRouter()
  const { signIn } = useAuth()
  const [step, setStep] = React.useState<Step>("intro")
  const [code, setCode] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [tried, setTried] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [fields, setFields] = React.useState<Record<string, string>>({})
  const [busy, setBusy] = React.useState(false)
  const [signInRequired, setSignInRequired] = React.useState(false)
  const [wait, setWait] = React.useState(0)

  React.useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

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
      await api.post(`/auth/start/${token}/otp`)
      setCode("")
      setWait(30)
      setStep("code")
    })

  const finish = (otp: string) =>
    run(async () => {
      try {
        const r = await api.post<{ accessToken?: string; signInRequired?: boolean }>(`/auth/start/${token}`, { code: otp, password: info.needsPassword ? password : undefined })
        if (r.signInRequired || !r.accessToken) return setSignInRequired(true)
        await signIn(r.accessToken)
        router.replace("/app")
      } catch (e) {
        // The code ran out or was wrong after all: ask for it again
        if (e instanceof ApiError && (e.fields.code || e.code === "OTP_INVALID")) {
          setCode("")
          setStep("code")
        }
        throw e
      }
    })

  const checkCode = (otp = code) =>
    run(async () => {
      if (!/^\d{6}$/.test(otp)) return setFields({ code: "Enter the 6-digit code" })
      if (!info.needsPassword) return finish(otp)
      try {
        await api.post(`/auth/start/${token}/check`, { code: otp })
      } catch (e) {
        setCode("")
        throw e
      }
      setStep("password")
    })

  const pwProblem = password ? passwordRule(password) : "Choose a password"
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (step === "intro") return void sendCode()
    if (step === "code") return void checkCode()
    setTried(true)
    if (!pwProblem) void finish(code)
  }

  if (signInRequired)
    return <AuthMessage tone="success" icon={<ShieldCheck />} title="Mobile verified" text="Your account uses two-step sign-in, so sign in the usual way to continue." action={<Link href="/login" className={buttonVariants({ size: "lg", className: authButton })}>Sign in</Link>} />

  const phone = `+91 ${info.mobile.replace(/\D/g, "").slice(-10).replace(/(\d{5})(\d{5})/, "$1 $2")}`
  const first = info.name.split(" ")[0]

  return (
    <form onSubmit={submit} className="grid" noValidate>
      <AuthTitle
        icon={step === "code" ? <Smartphone /> : step === "password" ? <ShieldCheck /> : undefined}
        title={step === "intro" ? `Welcome, ${first}` : step === "code" ? "Check your phone" : "Choose a password"}
        subtitle={
          step === "intro" ? <>{info.businessName ? <><b className="text-foreground">{info.businessName}</b> is ready on AHEAD. </> : null}{info.needsPassword ? "Verify your mobile and choose a password. Only you will know it." : "Verify your mobile to continue with your existing password."}</>
          : step === "code" ? <>We sent a 6-digit code by SMS to <b className="text-foreground">{phone}</b>.</>
          : "You'll use it with your email or mobile to sign in."
        }
      />
      <div className="grid gap-4">
        {step === "intro" && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 rounded-2xl border bg-card p-4 text-sm">
            <dt className="text-muted-foreground">Business</dt>
            <dd className="truncate font-medium">{info.businessName ?? "—"}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="truncate font-medium">{info.email}</dd>
            <dt className="text-muted-foreground">Mobile</dt>
            <dd className="font-medium tabular-nums">{phone}</dd>
          </dl>
        )}

        {step === "code" && (
          <div className="grid gap-2">
            <span className="text-sm font-medium">6-digit code</span>
            <OtpInput size="fill" value={code} onChange={(v) => { setCode(v); setFields({}) }} onComplete={(c) => void checkCode(c)} invalid={!!fields.code} disabled={busy} />
            {fields.code && <p className="text-xs text-destructive">{fields.code}</p>}
            <p className="text-xs text-muted-foreground">
              {wait > 0 ? `Send again in 0:${String(wait).padStart(2, "0")}` : <button type="button" className="font-medium text-primary hover:underline" onClick={() => void sendCode()} disabled={busy}>Send the code again</button>}
            </p>
          </div>
        )}

        {step === "password" && (
          <>
            <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden /> Mobile verified
            </p>
            <Field label="Create a password" error={fields.password ?? (tried ? pwProblem : null)}>
              <PasswordInput autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" aria-invalid={!!(fields.password ?? (tried && pwProblem))} />
            </Field>
            <PasswordStrength value={password} checks={passwordChecks(password)} />
          </>
        )}

        <FormError message={error} />
        <Button type="submit" size="lg" className={authButton} disabled={busy || (step === "code" && code.length !== 6)}>
          {busy && <Loader2 className="animate-spin" />}
          {busy ? "Please wait…" : step === "intro" ? `Send code to ${phone}` : step === "code" ? (info.needsPassword ? "Verify mobile" : "Verify and continue") : "Open my workspace"}
        </Button>
      </div>
    </form>
  )
}
