"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Check, CircleHelp, Loader2, MessageSquareText, ShieldCheck } from "lucide-react"
import {
  cleanMobile,
  email as emailRule,
  emailSuggestion,
  gstin as gstinRule,
  gstinStateMismatch,
  length,
  mobileIN,
  BUSINESS_TYPES,
  panTypeMismatch,
  type BusinessType,
  password as passwordRule,
  passwordStrength,
  personName,
  squish,
  stateName,
  upperNoSpaces,
} from "@contracts/validation"
import { BRANCH_BANDS, BRANCH_BAND_LABEL, GOALS, TEAM_SIZES, TEAM_SIZE_LABEL, industryName } from "@contracts/workspace"
import { AuthShell, AuthTitle } from "@/components/auth/auth-shell"
import { OAUTH_LABEL, OAUTH_MARK, OAuthButtons, useOAuthError, type OAuthProvider } from "@/components/auth/oauth-buttons"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Tip } from "@/components/ui/tooltip"
import { Field, FormError } from "@/components/form"
import { ChoiceChip, OnboardProgress, OtpInput } from "@/components/onboarding"
import { IndustrySelect, SearchSelect, StateSelect } from "@/components/search-select"
import { api, ApiError } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { captureReferral, referralFields } from "@/lib/referral"
import { useForm } from "@/lib/use-form"
import { cn } from "@/lib/utils"

// Signup v3. No step counter before the mobile is verified, so the first screen stays short:
//   You      name, email, mobile, password
//   Code     the SMS code proves the mobile (nothing is created yet)
// then three counted steps:
//   1 Business  name, GST yes/no (GSTIN fills the state and hints the business type)
//   2 About     business type, what you sell, team size, locations
//   3 Needs     what you'll use AHEAD for, coupon; this one makes the workspace
// What you sell is kept for us (industryRequested); every business still starts on the default
// names (Customers, Items…) until industry names come back.
// ?mode=business (signed in) shows steps 1–3 only and adds a business to the same login.

type Screen = "you" | "code" | "business" | "about" | "needs" | "duplicate"

const EMPTY = {
  name: "",
  mobile: "",
  email: "",
  password: "",
  businessName: "",
  gst: "" as "" | "yes" | "no",
  gstin: "",
  composition: false,
  stateCode: "",
  couponCode: "",
  terms: false,
  businessType: "",
  industry: "",
  teamSize: "",
  branches: "",
  goals: [] as string[],
}
type Values = typeof EMPTY

const YOU: (keyof Values)[] = ["name", "email", "mobile", "password", "terms"]
/** Started with Google or Microsoft: that account is the way in, so no password */
const YOU_OAUTH: (keyof Values)[] = ["name", "email", "mobile", "terms"]
const BUSINESS: (keyof Values)[] = ["businessName", "gst", "gstin", "stateCode"]
const ABOUT: (keyof Values)[] = ["businessType", "industry", "teamSize", "branches"]
const NEEDS: (keyof Values)[] = ["goals"]
/** The PAN's 4th letter tells most business types (P person, F firm, C company, T trust) */
const PAN_TYPE: Record<string, string> = { P: "proprietor", F: "partnership", C: "private_ltd", T: "trust" }
/** Marks an email or mobile the account check found in use; shown with a sign-in link */
const TAKEN = "taken"
const DRAFT_KEY = "ahead:signup"

export default function SignupPage() {
  return (
    <React.Suspense fallback={<div className="grid min-h-svh place-items-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>}>
      <SignupFlow />
    </React.Suspense>
  )
}

function SignupFlow() {
  const router = useRouter()
  const params = useSearchParams()
  const { status, signIn } = useAuth()
  const addBusiness = params.get("mode") === "business"
  const [screen, setScreen] = React.useState<Screen>(addBusiness ? "business" : "you")
  const [busy, setBusy] = React.useState(false)
  /** Proof that the mobile was verified, from screen 2; lasts 30 minutes */
  const [proof, setProof] = React.useState<string | null>(null)
  /** Signup that started with Google or Microsoft (?via=google): its name and email, kept by the API */
  const [oauth, setOauth] = React.useState<{ provider: OAuthProvider; email: string; emailVerified: boolean } | null>(null)
  const [oauthError, setOauthError] = useOAuthError()

  // A vendor's referral link credits them, even if the visitor signs up days later
  React.useEffect(() => captureReferral(), [])

  // Signed in on plain /signup → their workspace; "add business" needs a session.
  // Not right after creating one here: that goes to the loading screen instead.
  const createdRef = React.useRef(false)
  React.useEffect(() => {
    if (!addBusiness && status === "authenticated" && !createdRef.current) router.replace("/app")
    if (addBusiness && status === "anonymous") router.replace(`/login?next=${encodeURIComponent("/signup?mode=business")}`)
  }, [addBusiness, status, router])

  const form = useForm<Values>({
    initial: EMPTY,
    labels: { name: "Full name", mobile: "Mobile", email: "Email", password: "Password", terms: "Terms", businessName: "Business name", gst: "GST registration", gstin: "GSTIN", stateCode: "State", businessType: "Business type", industry: "What you sell", teamSize: "Team size", branches: "Locations", goals: "What you need" },
    clean: { name: squish, email: (v) => v.trim().toLowerCase(), mobile: cleanMobile, businessName: squish, gstin: upperNoSpaces, couponCode: (v) => v.trim().toUpperCase() },
    rules: {
      name: (v) => (!v.trim() ? "Enter your name" : personName(v)),
      mobile: (v) => (!v.trim() ? "Enter your mobile number" : mobileIN(v)),
      email: (v) => (!v.trim() ? "Enter your email" : emailRule(v)),
      password: (v) => (!v ? "Choose a password" : passwordRule(v)),
      terms: (v) => (v ? null : "Please accept the terms to continue"),
      businessName: (v) => (!v.trim() ? "Enter your business name" : length(2, 100, "Business name")(v)),
      gst: (v) => (v ? null : "Tell us if you're registered for GST"),
      gstin: (v, all) => (all.gst !== "yes" ? null : !v ? "Enter your GSTIN" : gstinRule(v) ?? gstinStateMismatch(v, all.stateCode)),
      stateCode: (v, all) => (all.gst === "yes" || v ? null : "Choose your state"),
      businessType: (v, all) => (!v ? "Choose your business type" : all.gst === "yes" && all.gstin.length === 15 ? panTypeMismatch(all.gstin.slice(2, 12), v as BusinessType) : null),
      industry: (v) => (v ? null : "Choose what you sell"),
      teamSize: (v) => (v ? null : "Choose your team size"),
      branches: (v) => (v ? null : "Choose how many locations"),
      goals: (v) => (v.length ? null : "Pick at least one"),
    },
    onSubmit: async () => undefined,
  })
  const v = form.values
  const mobile = cleanMobile(v.mobile)

  // A refresh or a slip of the back button keeps what was typed in this tab (never the password)
  const restored = React.useRef(false)
  React.useEffect(() => {
    if (restored.current || addBusiness) return
    restored.current = true
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as Partial<Values> | null
      if (saved) form.reset({ ...EMPTY, ...saved, password: "" })
    } catch {
      // storage blocked: start empty
    }
  }, [addBusiness, form])
  React.useEffect(() => {
    if (!restored.current || addBusiness) return
    const { password: _p, ...keep } = v
    void _p
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(keep))
    } catch {
      // ignore
    }
  }, [v, addBusiness])

  // Back from Google/Microsoft with a new email: fill in the name and email it gave us
  React.useEffect(() => {
    const via = new URLSearchParams(window.location.search).get("via")
    if (addBusiness || !via) return
    let live = true
    api
      .get<{ pending: { provider: OAuthProvider; email: string; name: string; emailVerified: boolean } | null }>("/auth/oauth/pending")
      .then(({ pending }) => {
        if (!live) return
        if (!pending) return setOauthError(`Your ${OAUTH_LABEL[via as OAuthProvider] ?? "Google"} sign-up ran out. Please continue again.`)
        setOauth({ provider: pending.provider, email: pending.email, emailVerified: pending.emailVerified })
        form.set("email", pending.email)
        if (pending.name && !form.values.name.trim()) form.set("name", pending.name)
        setScreen("you")
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
    // Once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const dropOAuth = () => {
    void api.delete("/auth/oauth/pending").catch(() => undefined)
    setOauth(null)
    form.set("email", "")
    window.history.replaceState(null, "", "/signup")
  }

  // ── Screen 1 → 2: check the email and mobile are free, then text the code ──
  const sendCode = async () => {
    await api.post("/auth/otp/send", { target: mobile, purpose: "signup" })
  }
  const submitYou = async () => {
    if (!form.check(oauth ? YOU_OAUTH : YOU)) return
    setBusy(true)
    form.setFormError(null)
    try {
      try {
        const taken = await api.get<{ email: boolean; mobile: boolean }>(`/public/signup/check?email=${encodeURIComponent(v.email.trim().toLowerCase())}&mobile=${mobile}`)
        if (taken.email || taken.mobile) return form.setServerErrors({ ...(taken.email ? { email: TAKEN } : {}), ...(taken.mobile ? { mobile: TAKEN } : {}) })
      } catch {
        // A failed check never blocks signup; the API checks again when the account is made
      }
      await sendCode()
      setProof(null)
      setScreen("code")
    } catch (err) {
      if (err instanceof ApiError && err.code === "MOBILE_TAKEN") form.setServerErrors({ mobile: TAKEN })
      else form.setFormError(err instanceof ApiError && err.code === "RATE_LIMITED" ? "Too many codes asked for. Please wait a few minutes and try again." : err instanceof Error ? err.message : "Couldn't send the code. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  // ── Screen 3: make the workspace ──
  const businessBody = () => ({
    businessName: v.businessName,
    gstRegistered: v.gst === "yes",
    gstin: v.gst === "yes" ? v.gstin : "",
    composition: v.gst === "yes" && v.composition,
    stateCode: v.stateCode,
    businessType: v.businessType || undefined,
    industryRequested: industryName(v.industry) ?? undefined,
    teamSize: v.teamSize || undefined,
    branches: v.branches || undefined,
    goals: v.goals,
    couponCode: v.couponCode,
    ...referralFields(),
    termsAccepted: v.terms || addBusiness,
  })
  const create = async () => {
    if (busy || !form.check([...BUSINESS, ...ABOUT, ...NEEDS])) return
    setBusy(true)
    form.setFormError(null)
    try {
      const make = async () =>
        addBusiness
          ? (await api.post<{ accessToken: string }>("/auth/businesses", businessBody())).accessToken
          : (await api.post<{ accessToken: string }>("/auth/signup", { name: v.name, email: v.email, mobile, ...(oauth ? {} : { password: v.password }), mobileVerificationToken: proof, ...businessBody() })).accessToken
      // Our licence service may blink for a moment: try once more by itself before saying anything
      const token = await make().catch(async (err) => {
        if (!(err instanceof ApiError && err.code === "PROVIDER_UNAVAILABLE")) throw err
        await new Promise((r) => setTimeout(r, 2500))
        return make()
      })
      createdRef.current = true
      try {
        sessionStorage.removeItem(DRAFT_KEY)
      } catch {
        // ignore
      }
      await signIn(token)
      router.replace("/app/welcome")
    } catch (err) {
      if (!(err instanceof ApiError)) return form.setFormError("Something went wrong. Please try again.")
      if (err.code === "DUPLICATE_TRIAL") setScreen("duplicate")
      else if (err.code === "PROVIDER_UNAVAILABLE") form.setFormError("We couldn't finish setting up your workspace just now. Your details are kept, so press the button again in a minute.")
      else if (err.code === "EMAIL_TAKEN" || err.code === "MOBILE_TAKEN") {
        setScreen("you")
        form.setServerErrors(err.code === "EMAIL_TAKEN" ? { email: TAKEN } : { mobile: TAKEN })
      } else if (err.code === "OTP_TOKEN_INVALID") {
        // The verified mobile ran out (30 minutes): one new code, then back here with the answers kept
        setProof(null)
        setScreen("code")
        void sendCode().catch(() => undefined)
      } else if (err.code === "VALIDATION_FAILED") {
        const mine = Object.fromEntries(Object.entries(err.fields).filter(([k]) => k in EMPTY)) as Partial<Record<keyof Values, string>>
        const keys = Object.keys(mine) as (keyof Values)[]
        if (keys.some((k) => YOU.includes(k))) setScreen("you")
        else if (keys.some((k) => BUSINESS.includes(k))) setScreen("business")
        else if (keys.some((k) => ABOUT.includes(k))) setScreen("about")
        if (Object.keys(mine).length) form.setServerErrors(mine)
        else form.setFormError(err.message)
      } else form.setFormError(err.requestId ? `${err.message} (reference ${err.requestId.slice(-8).toUpperCase()})` : err.message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * Tell AHEAD how far this signup got, so someone can call if it stops before the workspace is
   * made. Only after the mobile is verified; never waited for and never shown when it fails.
   */
  const report = (stage: "verified" | "business" | "about", token = proof) => {
    if (addBusiness || !token) return
    const answers =
      stage === "business"
        ? { businessName: v.businessName, gstin: v.gst === "yes" ? v.gstin : null, stateCode: v.gst === "yes" ? v.gstin.slice(0, 2) : v.stateCode || null }
        : stage === "about"
          ? { businessType: v.businessType, industry: industryName(v.industry) ?? null, teamSize: v.teamSize, branches: v.branches }
          : {}
    void api
      .post("/auth/signup/progress", { mobileVerificationToken: token, name: v.name, email: v.email, stage, ...answers, referralCode: referralFields().referralCode ?? null })
      .catch(() => undefined)
  }

  const toAbout = () => {
    if (!form.check(BUSINESS)) return
    // A valid GSTIN tells the business type; the owner can still change it
    const hint = v.gst === "yes" && v.gstin.length === 15 ? PAN_TYPE[v.gstin[5]] : undefined
    if (!v.businessType && hint) form.set("businessType", hint)
    report("business")
    setScreen("about")
  }
  const toNeeds = () => {
    if (!form.check(ABOUT)) return
    report("about")
    setScreen("needs")
  }

  const signInLink = (
    <>
      Already on AHEAD?{" "}
      <Link href="/login" className="font-semibold text-primary hover:underline">
        Sign in
      </Link>
    </>
  )

  return (
    <AuthShell variant="signup" back={addBusiness ? { href: "/app", label: "Back to AHEAD" } : { href: "/", label: "Back to home" }} corner={addBusiness ? undefined : signInLink}>
      <div className="[&_[data-slot=input]]:h-11">
        {screen === "you" && <YouScreen form={form} busy={busy} oauth={oauth} oauthError={oauthError} onOAuthError={setOauthError} onDropOAuth={dropOAuth} onSubmit={() => void submitYou()} />}
        {screen === "code" && (
          <CodeScreen
            mobile={mobile}
            onResend={sendCode}
            onBack={() => setScreen("you")}
            onVerified={(token) => {
              setProof(token)
              report("verified", token)
              setScreen("business")
            }}
          />
        )}
        {screen === "business" && <BusinessScreen form={form} addBusiness={addBusiness} onSubmit={toAbout} />}
        {screen === "about" && <AboutScreen form={form} onBack={() => setScreen("business")} onSubmit={toNeeds} />}
        {screen === "needs" && <NeedsScreen form={form} busy={busy} addBusiness={addBusiness} onBack={() => setScreen("about")} onSubmit={() => void create()} />}
        {screen === "duplicate" && <DuplicateScreen onBack={() => setScreen("needs")} />}
      </div>
    </AuthShell>
  )
}

type SignupForm = ReturnType<typeof useForm<Values>>

function Spinner() {
  return <Loader2 className="animate-spin" />
}

const STRENGTH = [
  { label: "", tone: "bg-muted" },
  { label: "Weak", tone: "bg-destructive" },
  { label: "Fair", tone: "bg-warning-solid" },
  { label: "Good", tone: "bg-success-solid" },
  { label: "Strong", tone: "bg-success-solid" },
]

function YouScreen({
  form,
  busy,
  oauth,
  oauthError,
  onOAuthError,
  onDropOAuth,
  onSubmit,
}: {
  form: SignupForm
  busy: boolean
  oauth: { provider: OAuthProvider; email: string; emailVerified: boolean } | null
  oauthError: string | null
  onOAuthError: (m: string) => void
  onDropOAuth: () => void
  onSubmit: () => void
}) {
  const v = form.values
  const [show, setShow] = React.useState(false)
  const strength = passwordStrength(v.password)
  const suggestion = v.email && !emailRule(v.email) ? emailSuggestion(v.email) : null
  const taken = (what: string, value: string) => (
    <>
      This {what} already has an AHEAD account.{" "}
      <Link href={`/login?for=${encodeURIComponent(value.trim())}`} className="font-medium underline underline-offset-2">
        Sign in
      </Link>
    </>
  )
  return (
    <>
      <AuthTitle
        title={oauth ? "Almost there" : "Create your account"}
        subtitle={oauth ? "Add your mobile number to finish. It's how we reach you and send sign-in codes." : "15 days free with every module. No card needed."}
      />
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <FormError message={oauthError} />
        {oauth ? (
          <OAuthChip provider={oauth.provider} email={oauth.email} onDrop={onDropOAuth} />
        ) : (
          <OAuthButtons intent="signup" onError={onOAuthError} divider="or with email" />
        )}
        <div className="grid gap-4">
        <Field label="Full name" required error={form.errors.name}>
          <Input mask="name" {...form.field("name")} autoComplete="name" autoFocus placeholder="Your name" />
        </Field>
        <Field
          label="Work email"
          required
          error={form.errors.email === TAKEN ? taken("email", v.email) : form.errors.email}
          hint={
            suggestion ? (
              <>
                Did you mean{" "}
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => form.set("email", suggestion)}>
                  {suggestion}
                </button>
                ?
              </>
            ) : undefined
          }
        >
          <Input mask="email" {...form.field("email")} type="email" autoComplete="email" placeholder="you@business.com" readOnly={!!oauth} className={cn(oauth && "bg-muted/60 text-muted-foreground")} />
        </Field>
        <Field label="Mobile" required error={form.errors.mobile === TAKEN ? taken("mobile number", v.mobile) : form.errors.mobile} hint="We'll text you a code to verify it next">
          <div className="flex gap-2">
            <span className="grid h-11 w-14 shrink-0 place-items-center rounded-3xl bg-muted text-sm text-muted-foreground">+91</span>
            <Input aria-label="Mobile" mask="mobile" {...form.field("mobile")} autoComplete="tel-national" inputMode="numeric" placeholder="98765 43210" />
          </div>
        </Field>
        {!oauth && (
        <Field
          label="Password"
          required
          error={form.errors.password}
          hint={[v.password ? STRENGTH[strength].label : "", v.password && strength < 4 ? (strength < 3 ? "add a symbol or make it longer" : "add a symbol") : "", "8+ characters with a letter and a number"].filter(Boolean).join(" · ")}
        >
          <div className="grid gap-2">
            <div className="relative">
              <Input aria-label="Password" {...form.field("password")} type={show ? "text" : "password"} autoComplete="new-password" placeholder="Create a password" className="pr-14" />
              <button type="button" className="absolute top-1/2 right-3 -translate-y-1/2 text-xs font-semibold text-primary hover:underline" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
            {v.password && (
              <div className="flex gap-1" aria-live="polite">
                {[1, 2, 3, 4].map((i) => (
                  <span key={i} className={cn("h-1 flex-1 rounded-full", i <= strength ? STRENGTH[strength].tone : "bg-muted")} />
                ))}
              </div>
            )}
          </div>
        </Field>
        )}
        </div>
        <div className="flex items-start gap-3 text-sm">
          <Checkbox id="terms-checkbox" name="terms" checked={v.terms} onCheckedChange={(c) => form.set("terms", !!c)} aria-invalid={!!form.errors.terms || undefined} className="mt-0.5" />
          <div>
            <label htmlFor="terms-checkbox" className="cursor-pointer select-none">
              I agree to the{" "}
            </label>
            <Link href="/terms" target="_blank" className="font-medium underline underline-offset-2 hover:text-foreground">
              Terms of Service
            </Link>{" "}
            <label htmlFor="terms-checkbox" className="cursor-pointer select-none">
              and{" "}
            </label>
            <Link href="/privacy" target="_blank" className="font-medium underline underline-offset-2 hover:text-foreground">
              Privacy Policy
            </Link>
            {form.errors.terms && <span className="mt-1 block text-xs text-destructive">{form.errors.terms}</span>}
          </div>
        </div>
        <FormError message={form.formError} />
        <Button type="submit" size="lg" className="mt-1 h-11 w-full shadow-[0_8px_20px_-8px] shadow-primary/60" disabled={busy}>
          {busy && <Spinner />} {busy ? "Sending code…" : "Continue"}
        </Button>
      </form>
    </>
  )
}

/** "Signing up with Google as x" in place of the buttons, with a way back to email */
function OAuthChip({ provider, email, onDrop }: { provider: OAuthProvider; email: string; onDrop: () => void }) {
  const Mark = OAUTH_MARK[provider]
  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-card px-3.5 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted"><Mark /></span>
      <span className="grid min-w-0 flex-1 leading-tight">
        <span className="text-sm text-muted-foreground">Signing up with {OAUTH_LABEL[provider]}</span>
        <span className="truncate text-sm font-semibold">{email}</span>
      </span>
      <button type="button" className="shrink-0 text-xs font-medium text-primary hover:underline" onClick={onDrop}>
        Use another email
      </button>
    </div>
  )
}

function CodeScreen({ mobile, onResend, onBack, onVerified }: { mobile: string; onResend: () => Promise<void>; onBack: () => void; onVerified: (token: string) => void }) {
  const [code, setCode] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [wait, setWait] = React.useState(30)
  React.useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  const verify = async (c = code) => {
    if (!/^\d{6}$/.test(c)) return setError("Enter the 6-digit code")
    setBusy(true)
    setError(null)
    try {
      const { verificationToken } = await api.post<{ verificationToken: string }>("/auth/otp/verify", { target: mobile, purpose: "signup", code: c })
      onVerified(verificationToken)
    } catch (err) {
      setCode("")
      const left = err instanceof ApiError ? err.details?.attemptsLeft : undefined
      setError(err instanceof ApiError ? (typeof left === "number" ? `${err.message} ${left} ${left === 1 ? "try" : "tries"} left.` : err.message) : "Couldn't check the code. Please try again.")
    } finally {
      setBusy(false)
    }
  }
  const resend = async () => {
    setError(null)
    setCode("")
    try {
      await onResend()
      setWait(30)
    } catch (err) {
      setError(err instanceof ApiError && err.code === "RATE_LIMITED" ? "Too many codes asked for. Please wait a few minutes." : "Couldn't send the code. Please try again.")
    }
  }

  return (
    <div className="grid gap-7 text-center">
      <div className="grid justify-items-center gap-4">
        <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary ring-8 ring-primary/5">
          <MessageSquareText className="size-6" />
        </span>
        <div className="grid gap-2">
          <h1 className="text-3xl leading-tight font-bold tracking-tight">Check your phone</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            We sent a 6-digit code to
            <br />
            <strong className="font-semibold text-foreground tabular-nums">+91 {mobile.replace(/(\d{5})(\d{5})/, "$1 $2")}</strong>{" "}
            <button type="button" className="font-medium text-primary hover:underline" onClick={onBack}>
              Change
            </button>
          </p>
        </div>
      </div>
      <form
        className="grid gap-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void verify()
        }}
      >
        <div className="grid gap-2">
          <OtpInput size="fill" value={code} onChange={setCode} onComplete={(c) => void verify(c)} invalid={!!error} disabled={busy} />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <Button type="submit" size="lg" className="h-11 w-full shadow-[0_8px_20px_-8px] shadow-primary/60" disabled={busy || code.length !== 6}>
          {busy && <Spinner />} {busy ? "Checking…" : "Verify mobile"}
        </Button>
        <p className="text-sm text-muted-foreground">
          Didn&apos;t get the code?{" "}
          {wait > 0 ? (
            <span className="tabular-nums">Resend in 0:{String(wait).padStart(2, "0")}</span>
          ) : (
            <button type="button" className="font-medium text-primary hover:underline" onClick={() => void resend()}>
              Resend code
            </button>
          )}
        </p>
      </form>
    </div>
  )
}

/** Shown on the (?) next to the composition tick */
const COMPOSITION_HELP =
  "A simpler GST scheme for small businesses (turnover up to ₹1.5 crore, ₹50 lakh for services). You pay a flat rate on sales (1% for traders, 5% for restaurants, 6% for services), don't charge GST on your bills and issue a Bill of Supply instead, and can't claim input tax credit. AHEAD prints your bills that way. Not sure? Leave it unticked; you can change it in Settings."

function BusinessScreen({ form, addBusiness, onSubmit }: { form: SignupForm; addBusiness: boolean; onSubmit: () => void }) {
  const v = form.values
  const gstOk = v.gst === "yes" && v.gstin.length === 15 && !gstinRule(v.gstin)
  // A valid GSTIN decides the state
  React.useEffect(() => {
    if (gstOk && v.stateCode !== v.gstin.slice(0, 2)) form.set("stateCode", v.gstin.slice(0, 2))
  }, [gstOk, v.gstin, v.stateCode, form])

  return (
    <>
      <OnboardProgress current={1} className="mb-7" />
      <AuthTitle
        title={addBusiness ? "Add a business" : "Your business"}
        subtitle={
          addBusiness ? (
            "Just the basics for your bills. You can change these later in Settings."
          ) : (
            <>
              <span className="inline-flex items-center gap-1 font-medium text-success ">
                <ShieldCheck className="size-3.5" /> Mobile verified.
              </span>{" "}
              Now a few details for your bills.
            </>
          )
        }
      />
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <Field label="Business name" required error={form.errors.businessName} hint="Printed on your invoices">
          <Input {...form.field("businessName")} autoComplete="organization" autoFocus placeholder="e.g. Sharma Traders" />
        </Field>

        <div className="grid gap-1.5">
          <span className="text-sm font-medium" id="gst-q">
            Registered for GST? <span className="text-destructive" aria-hidden>*</span>
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-xl border bg-muted/60 p-1" role="radiogroup" aria-labelledby="gst-q" aria-invalid={!!form.errors.gst || undefined}>
            {(
              [
                ["yes", "Yes, I have a GSTIN"],
                ["no", "No"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={v.gst === k}
                onClick={() => form.set("gst", k)}
                className={cn("h-9 rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:text-foreground", v.gst === k && "bg-background text-foreground shadow-sm")}
              >
                {label}
              </button>
            ))}
          </div>
          {form.errors.gst && <p className="text-xs text-destructive">{form.errors.gst}</p>}
        </div>

        {v.gst === "yes" && (
          <>
            <Field label="GSTIN" required error={form.errors.gstin} success={gstOk && !form.errors.gstin ? `Valid · ${stateName(v.gstin.slice(0, 2))} · PAN ${v.gstin.slice(2, 12)}` : null} hint="15 characters. Your state is taken from it.">
              <Input mask="gstin" {...form.field("gstin")} maxLength={15} className="font-mono uppercase" spellCheck={false} autoCapitalize="characters" placeholder="27ABCDE1234F1Z5" />
            </Field>
            <div className="-mt-1 flex items-center gap-2.5 text-sm">
              <Checkbox id="composition" checked={v.composition} onCheckedChange={(c) => form.set("composition", !!c)} />
              <label htmlFor="composition" className="cursor-pointer select-none">
                I&apos;m on the Composition scheme
              </label>
              <Tip label={COMPOSITION_HELP} className="max-w-72 leading-relaxed font-normal">
                <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="What is the Composition scheme?">
                  <CircleHelp className="size-4" />
                </button>
              </Tip>
            </div>
          </>
        )}

        {v.gst === "no" && (
          <Field label="State" required error={form.errors.stateCode} hint="Decides CGST + SGST or IGST on your bills">
            <StateSelect {...form.pick("stateCode")} />
          </Field>
        )}

        <FormError message={form.formError} />
        <Button type="submit" size="lg" className="mt-1 h-11 w-full shadow-[0_8px_20px_-8px] shadow-primary/60" >
          Continue
        </Button>
      </form>
    </>
  )
}

/** Back link under a step's main button */
function StepBack({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="inline-flex items-center justify-center gap-1 text-sm text-muted-foreground hover:text-foreground" onClick={onBack}>
      <ArrowLeft className="size-3.5" /> Back
    </button>
  )
}

/** A row of one-click answers (team size, locations) */
function Choices({ label, value, options, error, onPick }: { label: string; value: string; options: { key: string; label: string }[]; error?: string; onPick: (k: string) => void }) {
  const id = React.useId()
  return (
    <div className="grid gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label} <span className="text-destructive" aria-hidden>*</span>
      </span>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-labelledby={id}>
        {options.map((o) => (
          <ChoiceChip key={o.key} selected={value === o.key} onClick={() => onPick(o.key)} className="h-10 justify-center rounded-xl px-2 text-center">
            {o.label}
          </ChoiceChip>
        ))}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function AboutScreen({ form, onBack, onSubmit }: { form: SignupForm; onBack: () => void; onSubmit: () => void }) {
  const v = form.values
  const fromPan = v.gst === "yes" && v.gstin.length === 15 && PAN_TYPE[v.gstin[5]] === v.businessType
  return (
    <>
      <OnboardProgress current={2} className="mb-7" />
      <AuthTitle title="About your business" subtitle="Helps us set things up the right way for you." />
      <form
        className="grid gap-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <Field label="Business type" required error={form.errors.businessType} hint={fromPan ? "Taken from your GSTIN" : undefined}>
          <SearchSelect {...form.pick("businessType")} options={BUSINESS_TYPES.map((t) => ({ value: t.key, label: t.label }))} placeholder="Choose" />
        </Field>
        <Field label="What do you sell?" required error={form.errors.industry}>
          <IndustrySelect {...form.pick("industry")} placeholder="e.g. Kirana, salon, clinic…" />
        </Field>
        <Choices label="How many people work here?" value={v.teamSize} error={form.errors.teamSize} onPick={(k) => form.set("teamSize", k)} options={TEAM_SIZES.map((k) => ({ key: k, label: TEAM_SIZE_LABEL[k].replace(" people", "") }))} />
        <Choices label="How many shops or branches?" value={v.branches} error={form.errors.branches} onPick={(k) => form.set("branches", k)} options={BRANCH_BANDS.map((k) => ({ key: k, label: BRANCH_BAND_LABEL[k].replace(/ locations?/, "") }))} />
        <Button type="submit" size="lg" className="mt-1 h-11 w-full shadow-[0_8px_20px_-8px] shadow-primary/60">
          Continue
        </Button>
        <StepBack onBack={onBack} />
      </form>
    </>
  )
}

function NeedsScreen({ form, busy, addBusiness, onBack, onSubmit }: { form: SignupForm; busy: boolean; addBusiness: boolean; onBack: () => void; onSubmit: () => void }) {
  const v = form.values
  const [coupon, setCoupon] = React.useState(!!v.couponCode)
  const toggle = (k: string) => form.set("goals", v.goals.includes(k) ? v.goals.filter((g) => g !== k) : [...v.goals, k])
  return (
    <>
      <OnboardProgress current={3} className="mb-7" />
      <AuthTitle title="What will you use AHEAD for?" subtitle="Pick all that fit. Every module stays open during your free trial." />
      <form
        className="grid gap-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <div className="grid gap-1.5">
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="What you need">
            {GOALS.map((g) => {
              const on = v.goals.includes(g.key)
              return (
                <button
                  key={g.key}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(g.key)}
                  className={cn(
                    "flex items-start gap-2.5 rounded-xl border bg-card p-3 text-left transition hover:border-primary/60 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                    on && "border-primary bg-primary/5"
                  )}
                >
                  <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>{on && <Check className="size-3" strokeWidth={3} />}</span>
                  <span className="grid gap-0.5">
                    <span className="text-sm leading-tight font-semibold">{g.label}</span>
                    <span className="text-xs leading-tight text-muted-foreground">{g.description}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {form.errors.goals && <p className="text-xs text-destructive">{form.errors.goals}</p>}
        </div>

        {coupon ? (
          <Field label="Coupon code" hint="Checked when your workspace is made">
            <Input mask="code" {...form.field("couponCode")} placeholder="Optional" />
          </Field>
        ) : (
          <button type="button" className="justify-self-start text-sm font-medium text-primary hover:underline" onClick={() => setCoupon(true)}>
            Have a coupon code?
          </button>
        )}

        <FormError message={form.formError} />
        <Button type="submit" size="lg" className="h-11 w-full shadow-[0_8px_20px_-8px] shadow-primary/60" disabled={busy}>
          {busy && <Spinner />} {busy ? "Setting up…" : addBusiness ? "Add business" : "Create my workspace"}
        </Button>
        <StepBack onBack={onBack} />
      </form>
    </>
  )
}

function DuplicateScreen({ onBack }: { onBack: () => void }) {
  return (
    <>
      <AuthTitle title="A free trial was already used" subtitle="These details were used for an AHEAD trial before, so we can't start another one. You can start right away on a paid plan." />
      <div className="grid gap-3">
        <Link href="/#pricing" className="inline-flex h-11 items-center justify-center rounded-4xl bg-primary px-4 text-sm font-medium text-primary-foreground">
          Choose a plan
        </Link>
        <a href="mailto:sales@ahead.software?subject=Start%20AHEAD%20on%20a%20paid%20plan" className="inline-flex h-11 items-center justify-center rounded-4xl border bg-background px-4 text-sm font-medium">
          Talk to sales
        </a>
        <button type="button" className="mt-1 inline-flex items-center justify-center gap-1 text-sm text-muted-foreground hover:text-foreground" onClick={onBack}>
          <ArrowLeft className="size-3.5" /> Back
        </button>
      </div>
    </>
  )
}
