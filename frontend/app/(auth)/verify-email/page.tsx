"use client"

import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Loader2, MailCheck, MailX } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { AuthLoading, AuthMessage, authButton } from "@/components/auth/auth-shell"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"

// The link in the "confirm your email" message. Opening it confirms the email; the answer says so
// and offers the one next step.

function VerifyEmail() {
  const token = useSearchParams().get("token")
  const { status, reload } = useAuth()
  const [result, setResult] = React.useState<{ ok: boolean; message: string } | null>(null)
  const [resend, setResend] = React.useState<"idle" | "busy" | "sent">("idle")
  const [resendError, setResendError] = React.useState<string | null>(null)
  const state = token ? result : { ok: false, message: "This link is missing a part." }
  const started = React.useRef(false)

  React.useEffect(() => {
    if (started.current) return
    started.current = true
    if (!token) return
    api
      .post("/auth/email/verify", { token })
      .then(() => {
        setResult({ ok: true, message: "Thank you. Your email is confirmed, so bills and alerts can reach you there." })
        if (status === "authenticated") void reload()
      })
      // A wrong or cut-off link fails the server's format check; say what it means, not "fields are invalid"
      .catch((e) => setResult({ ok: false, message: e instanceof ApiError && e.code === "VALIDATION_FAILED" ? "This link is not complete or has a mistake." : errorMessage(e) }))
  }, [token, status, reload])

  if (!state) return <AuthLoading label="Confirming your email…" />
  const signedIn = status === "authenticated"
  if (state.ok)
    return <AuthMessage tone="success" icon={<MailCheck />} title="Email confirmed" text={state.message} action={<Link href={signedIn ? "/app" : "/login"} className={buttonVariants({ size: "lg", className: authButton })}>{signedIn ? "Go to dashboard" : "Sign in"}</Link>} />

  const sendAgain = () => {
    setResend("busy")
    setResendError(null)
    api
      .post("/auth/email/resend")
      .then(() => setResend("sent"))
      .catch((e) => {
        setResend("idle")
        setResendError(errorMessage(e))
      })
  }
  return (
    <AuthMessage
      tone="danger"
      icon={<MailX />}
      title="We couldn't confirm your email"
      text={state.message}
      action={
        signedIn ? (
          <>
            {resendError && <p className="rounded-xl border border-destructive/20 bg-destructive/5 px-3.5 py-2.5 text-sm text-destructive" role="alert">{resendError}</p>}
            <Button size="lg" className={authButton} disabled={resend !== "idle"} onClick={sendAgain}>
              {resend === "busy" && <Loader2 className="animate-spin" />} {resend === "sent" ? "New link sent — check your email" : "Send a new link"}
            </Button>
            <Link href="/app" className="text-center text-sm text-muted-foreground hover:text-foreground">Go to dashboard</Link>
          </>
        ) : (
          <Link href="/login?next=%2Fverify-email" className={buttonVariants({ size: "lg", className: authButton })}>Sign in</Link>
        )
      }
      note={signedIn ? null : "After you sign in, use Resend link in the yellow bar at the top to get a new one."}
    />
  )
}

export default function VerifyEmailPage() {
  return (
    <React.Suspense>
      <VerifyEmail />
    </React.Suspense>
  )
}
