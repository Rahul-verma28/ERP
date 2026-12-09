"use client"

import * as React from "react"
import { api, ApiError, onIdentityChange, refreshAccessToken, serverUnavailable, setAccessToken, tokenIdentity } from "@/lib/api"
import type { LockReason, Me, ModuleKey } from "@/lib/types"

interface AuthState {
  /** "unavailable" = the API or database is down; the session may still be valid */
  status: "loading" | "anonymous" | "authenticated" | "unavailable"
  me: Me | null
  /** Store a fresh access token (after login/signup) and load /me */
  signIn: (accessToken: string) => Promise<Me>
  signOut: () => Promise<void>
  reload: () => Promise<Me | null>
  /** Retry restoring the session after the server was unavailable */
  retry: () => Promise<void>
  switchTenant: (tenantId: string) => Promise<void>
  /** UI convenience only — the API enforces every permission */
  can: (permission: string) => boolean
  /** Why the plan holds back a permission the role has (null = not held back by the plan) */
  lockOf: (permission: string) => LockReason | null
  canView: (module: ModuleKey | "tenant") => boolean
  term: (key: string, fallback?: string) => string
}

const AuthContext = React.createContext<AuthState | null>(null)

// Tabs of one browser share the sign-in cookie: each tells the others who is signed in now
const CHANNEL = "ahead-auth"
function tellOtherTabs() {
  if (typeof BroadcastChannel === "undefined") return
  const ch = new BroadcastChannel(CHANNEL)
  ch.postMessage({ identity: tokenIdentity() })
  ch.close()
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = React.useState<AuthState["status"]>("loading")
  const [me, setMe] = React.useState<Me | null>(null)

  const reload = React.useCallback(async () => {
    try {
      const data = await api.get<Me>("/me")
      setMe(data)
      setStatus("authenticated")
      return data
    } catch (e) {
      const down = e instanceof ApiError && (e.status === 0 || e.status >= 500)
      if (!down) setMe(null)
      setStatus(down ? "unavailable" : "anonymous")
      return null
    }
  }, [])

  const restore = React.useCallback(async () => {
    const token = await refreshAccessToken()
    if (token) await reload()
    else setStatus(serverUnavailable ? "unavailable" : "anonymous")
  }, [reload])

  React.useEffect(() => {
    refreshAccessToken().then((token) => {
      if (token) void reload()
      else setStatus(serverUnavailable ? "unavailable" : "anonymous")
    })
  }, [reload])

  // Someone else signed in (or out, or switched business) in another tab: start over as them, so
  // this tab never shows one person's menu while the server answers as another
  React.useEffect(() => {
    onIdentityChange(() => window.location.reload())
    const ch = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL)
    if (ch) ch.onmessage = (e: MessageEvent<{ identity: string }>) => {
      if (tokenIdentity() && e.data.identity !== tokenIdentity()) window.location.reload()
    }
    return () => {
      onIdentityChange(null)
      ch?.close()
    }
  }, [])

  // Keep retrying quietly while the server is down
  React.useEffect(() => {
    if (status !== "unavailable") return
    const t = setInterval(() => void restore(), 10_000)
    return () => clearInterval(t)
  }, [status, restore])

  const signIn = React.useCallback(
    async (accessToken: string) => {
      setAccessToken(accessToken)
      const data = await reload()
      if (!data) throw new Error("Could not load your account.")
      tellOtherTabs()
      return data
    },
    [reload]
  )

  const signOut = React.useCallback(async () => {
    await api.post("/auth/logout").catch(() => undefined)
    setAccessToken(null)
    setMe(null)
    setStatus("anonymous")
    tellOtherTabs()
  }, [])

  const switchTenant = React.useCallback(
    async (tenantId: string) => {
      const { accessToken } = await api.post<{ accessToken: string }>("/auth/switch-tenant", { tenantId })
      // Close the pages of the old place first: anything they load with the new token fails
      // ("No active business") and flashes an error
      setStatus("loading")
      setAccessToken(accessToken)
      await reload()
      tellOtherTabs()
    },
    [reload]
  )

  const value = React.useMemo<AuthState>(
    () => ({
      status,
      me,
      signIn,
      signOut,
      reload,
      retry: restore,
      switchTenant,
      can: (p) => !!me?.permissions?.[p],
      lockOf: (p) => me?.locked?.[p] ?? null,
      canView: (m) => Object.keys(me?.permissions ?? {}).some((k) => k.startsWith(`${m}.`) && k.endsWith(".view")),
      term: (key, fallback) => me?.terms?.[key] ?? fallback ?? key,
    }),
    [status, me, signIn, signOut, reload, restore, switchTenant]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = React.useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider")
  return ctx
}
