"use client"

import * as React from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { OrDivider } from "@/components/auth/auth-shell"
import { api, errorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"

// "Continue with Google / Microsoft" on sign-in and signup. Each button shows only when that
// provider is set up on the server. A click asks the API for the provider's address and goes
// there; the provider sends the person back to the API, which signs them in or carries on to signup.

export type OAuthProvider = "google" | "microsoft"
export const OAUTH_LABEL: Record<OAuthProvider, string> = { google: "Google", microsoft: "Microsoft" }

export function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-[18px]", className)} aria-hidden>
      <path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.8 14.2a6.6 6.6 0 0 1 0-4.3V7.1H2.1a11 11 0 0 0 0 9.9z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z" />
    </svg>
  )
}

export function MicrosoftMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-[18px]", className)} aria-hidden>
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  )
}

export const OAUTH_MARK: Record<OAuthProvider, (p: { className?: string }) => React.ReactElement> = { google: GoogleMark, microsoft: MicrosoftMark }

let cached: Promise<Record<OAuthProvider, boolean>> | null = null
/** Which providers the server offers (asked once per page load) */
export function useOAuthProviders() {
  const [on, setOn] = React.useState<Record<OAuthProvider, boolean> | null>(null)
  React.useEffect(() => {
    cached ??= api.get<Record<OAuthProvider, boolean>>("/auth/oauth/providers").catch(() => {
      cached = null
      return { google: false, microsoft: false }
    })
    let live = true
    void cached.then((v) => live && setOn(v))
    return () => {
      live = false
    }
  }, [])
  return on
}

/** Why a Google/Microsoft sign-in came back without signing in (?oauth_error=… from the API) */
export function oauthErrorMessage(reason: string | null, provider: string | null) {
  if (!reason) return null
  const who = OAUTH_LABEL[provider as OAuthProvider] ?? "The provider"
  switch (reason) {
    case "cancelled":
      return `${who} sign-in was cancelled.`
    case "expired":
      return "That sign-in took too long or was opened in another browser. Please try again."
    case "disabled":
      return "This account is turned off. Ask the owner of your business."
    case "link_needed":
      return `An AHEAD account already uses this email, but ${who} didn't confirm it is yours. Sign in with your password or a mobile code, then connect ${who} in My account.`
    case "taken":
      return `This ${who} account is already connected to another AHEAD login.`
    case "no_email":
      return `Your ${who} account has no email address. Please sign in another way.`
    case "unavailable":
      return `${who} didn't answer. Please try again in a minute.`
    case "off":
      return `Sign-in with ${who} isn't available right now.`
    default:
      return `${who} sign-in didn't finish. Please try again.`
  }
}

/** Reads ?oauth_error=&provider= once and removes them from the address bar */
export function useOAuthError() {
  const [message, setMessage] = React.useState<string | null>(null)
  React.useEffect(() => {
    const url = new URL(window.location.href)
    const reason = url.searchParams.get("oauth_error")
    if (!reason) return
    const t = setTimeout(() => setMessage(oauthErrorMessage(reason, url.searchParams.get("provider"))), 0)
    url.searchParams.delete("oauth_error")
    url.searchParams.delete("provider")
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    return () => clearTimeout(t)
  }, [])
  return [message, setMessage] as const
}

/**
 * The buttons, side by side. Renders nothing until the server says which providers are on, and
 * nothing at all when none is, so the page never shows a button that can't work.
 */
export function OAuthButtons({
  intent,
  next,
  onError,
  divider,
  className,
}: {
  intent: "signin" | "signup"
  /** Where to go after signing in (read at click time) */
  next?: () => string | null
  onError: (message: string) => void
  /** Words on the line under the buttons, e.g. "or with email" */
  divider?: string
  className?: string
}) {
  const on = useOAuthProviders()
  const [busy, setBusy] = React.useState<OAuthProvider | null>(null)
  const list = (Object.keys(OAUTH_LABEL) as OAuthProvider[]).filter((p) => on?.[p])
  if (!on) return <div className={cn("h-11", className)} aria-hidden />
  if (!list.length) return null

  const go = async (p: OAuthProvider) => {
    setBusy(p)
    try {
      const to = next?.()
      const { url } = await api.post<{ url: string }>(`/auth/oauth/${p}/start`, { intent, ...(to ? { next: to } : {}) })
      window.location.assign(url)
    } catch (err) {
      setBusy(null)
      onError(errorMessage(err))
    }
  }

  return (
    <div className={cn("grid gap-4", className)}>
      <div className={cn("grid gap-2.5", list.length > 1 && "sm:grid-cols-2")}>
        {list.map((p) => {
          const Mark = OAUTH_MARK[p]
          return (
            <Button key={p} type="button" variant="outline" size="lg" className="h-11 w-full bg-background" disabled={!!busy} onClick={() => void go(p)}>
              {busy === p ? <Loader2 className="animate-spin" /> : <Mark />}
              {list.length > 1 ? OAUTH_LABEL[p] : `Continue with ${OAUTH_LABEL[p]}`}
            </Button>
          )
        })}
      </div>
      {divider && <OrDivider>{divider}</OrDivider>}
    </div>
  )
}
