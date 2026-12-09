import Link from "next/link"
import { ArrowLeft, Check, TrendingUp } from "lucide-react"
import { cn } from "@/lib/utils"

// The sign-in family's frame: a dark brand panel on the left and the form on the right, centred.
// The panel shows a small picture of the product (an invoice and today's sales) instead of a wall
// of text. Sign-in and signup say different things there. On phones only the form shows, with
// the logo above it. The panel stays dark in light and dark themes alike.

export function BrandMark({ light = false, className }: { light?: boolean; className?: string }) {
  return (
    <Link href="/" className={cn("inline-flex items-center gap-2.5", className)}>
      <span className={cn("grid size-9 place-items-center rounded-xl text-base font-extrabold", light ? "bg-card text-[#141a3a]" : "bg-primary text-primary-foreground")}>A</span>
      <span className={cn("text-[15px] font-bold tracking-wide", light ? "text-primary-foreground" : "text-foreground")}>AHEAD ERP</span>
    </Link>
  )
}

const COPY = {
  signin: {
    title: (
      <>
        Your billing, stock and money, <span className="bg-gradient-to-r from-highlight-solid to-highlight-solid bg-clip-text text-transparent">in one place</span>
      </>
    ),
    text: "Pick up right where your team left off.",
    points: ["GST invoices your CA can trust", "Stock moves with every sale", "Every change on record"],
  },
  signup: {
    title: (
      <>
        Your business, <span className="bg-gradient-to-r from-highlight-solid to-highlight-solid bg-clip-text text-transparent">set up in 2 minutes</span>
      </>
    ),
    text: "Start billing today. Add your team, stock and accounts when you're ready.",
    points: ["15-day free trial of every module", "No card needed", "Free plan after the trial, your data stays"],
  },
  partner: {
    title: (
      <>
        Grow your business <span className="bg-gradient-to-r from-highlight-solid to-highlight-solid bg-clip-text text-transparent">with AHEAD</span>
      </>
    ),
    text: "Bring shops and businesses near you onto AHEAD — billing, stock, GST and accounts in one place — and earn as they grow.",
    points: ["Earn on every business you bring, or resell at a partner discount", "A person at AHEAD to help you and your clients", "Applying is free. AHEAD reviews every application"],
  },
} as const

/** How working with AHEAD starts, for the become-a-partner page */
function PartnerSteps() {
  const steps = [
    ["Send this form", "Two minutes. Tell us who you are and the businesses you work with."],
    ["We call you", "Someone from AHEAD calls within two working days to talk it through."],
    ["Get your login", "Once approved, a link by email lets you set your password and start."],
  ] as const
  return (
    <ol className="grid max-w-md">
      {steps.map(([title, text], i) => (
        <li key={title} className="relative grid grid-cols-[36px_1fr] gap-4 pb-6 last:pb-0">
          {i < steps.length - 1 && <span aria-hidden className="absolute top-9 bottom-0 left-[17px] w-px bg-card/15" />}
          <span className="grid size-9 place-items-center rounded-full border border-white/15 bg-card/[0.06] text-sm font-bold text-highlight">{i + 1}</span>
          <span className="grid gap-0.5 pt-1.5">
            <span className="text-sm font-semibold text-primary-foreground">{title}</span>
            <span className="text-[13px] leading-relaxed text-highlight/65">{text}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

/** A small, made-up picture of the product: one paid invoice and today's sales */
function ProductPreview() {
  const bars = [38, 52, 44, 63, 58, 72, 86]
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-[440px] pb-[116px] select-none">
      <div className="mr-10 rounded-2xl border border-white/10 bg-card/[0.06] p-5 shadow-2xl shadow-black/40 backdrop-blur-md">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[11px] font-medium tracking-wider text-highlight/60 uppercase">Tax invoice</p>
            <p className="mt-0.5 font-mono text-sm font-semibold">INV/26-27/0042</p>
          </div>
          <span className="rounded-full bg-success-solid/15 px-2.5 py-0.5 text-[11px] font-semibold text-success">Paid</span>
        </div>
        <div className="mt-4 grid gap-2 text-[13px]">
          {[
            ["Cotton shirts × 12", "₹14,400"],
            ["Denim jeans × 6", "₹6,600"],
          ].map(([a, b]) => (
            <div key={a} className="flex justify-between text-highlight/80">
              <span>{a}</span>
              <span className="tabular-nums">{b}</span>
            </div>
          ))}
          <div className="flex justify-between text-highlight/55">
            <span>CGST 9% + SGST 9%</span>
            <span className="tabular-nums">₹3,780</span>
          </div>
          <div className="mt-1 flex justify-between border-t border-white/10 pt-2.5 font-semibold">
            <span>Total</span>
            <span className="tabular-nums">₹24,780</span>
          </div>
        </div>
      </div>
      <div className="absolute right-0 bottom-0 w-44 rounded-2xl border border-white/10 bg-[#161c3d]/90 p-4 shadow-2xl shadow-black/50 backdrop-blur-md xl:-right-10">
        <p className="text-[11px] text-highlight/60">Today&apos;s sales</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-lg font-bold tabular-nums">
          ₹48,250 <TrendingUp className="size-3.5 text-success" />
        </p>
        <div className="mt-3 flex h-10 items-end gap-1">
          {bars.map((h, i) => (
            <span key={i} className={cn("flex-1 rounded-sm", i === bars.length - 1 ? "bg-highlight-solid" : "bg-card/15")} style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
    </div>
  )
}

/** The dark panel: logo, headline, a picture of the product, three short points */
export function BrandPanel({ variant = "signin", className }: { variant?: "signin" | "signup" | "partner"; className?: string }) {
  const c = COPY[variant]
  return (
    <aside className={cn("relative hidden shrink-0 flex-col overflow-hidden bg-[#0b0f24] text-primary-foreground lg:flex", className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_10%_0%,rgba(37,51,146,0.6),transparent_55%),radial-gradient(ellipse_at_90%_100%,rgba(88,56,190,0.5),transparent_55%)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.06] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
      <div className="relative flex flex-1 flex-col px-10 py-9 xl:px-14">
        <BrandMark light />
        <div className="my-auto grid gap-12 py-10">
          <div className="grid max-w-md gap-3">
            <h2 className="text-[32px] leading-[1.15] font-bold tracking-tight text-balance">{c.title}</h2>
            <p className="text-[15px] leading-relaxed text-highlight/70">{c.text}</p>
          </div>
          {variant === "partner" ? <PartnerSteps /> : <ProductPreview />}
          <ul className="grid gap-2.5">
            {c.points.map((p) => (
              <li key={p} className="flex items-center gap-2.5 text-sm text-highlight/85">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-success-solid/15 text-success">
                  <Check className="size-3" strokeWidth={3} />
                </span>
                {p}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-highlight/45">© {new Date().getFullYear()} AHEAD ERP · Made in India</p>
      </div>
    </aside>
  )
}

/** Brand panel left, the page's form right */
export function AuthShell({
  children,
  back = { href: "/", label: "Back to home" },
  wide = false,
  variant = "signin",
  corner,
}: {
  children: React.ReactNode
  back?: { href: string; label: string } | null
  wide?: boolean
  variant?: "signin" | "signup" | "partner"
  /** Top right of the form side, e.g. "New to AHEAD? Start free trial" */
  corner?: React.ReactNode
}) {
  return (
    <div className="flex min-h-svh bg-background">
      <BrandPanel variant={variant} className="w-[44%] max-w-[680px]" />
      <div className="flex min-w-0 flex-1 flex-col bg-[#f8f9fc] dark:bg-background">
        <div className="flex min-h-14 items-center justify-between gap-3 px-5 pt-5 sm:px-8">
          <span className="flex items-center gap-4">
            <BrandMark className="lg:hidden" />
            {back && (
              <Link href={back.href} className="hidden items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground lg:inline-flex">
                <ArrowLeft className="size-3.5" /> {back.label}
              </Link>
            )}
          </span>
          {corner && <span className="text-[13px] text-muted-foreground">{corner}</span>}
        </div>
        <main className="flex flex-1 items-start justify-center px-5 py-10 sm:items-center sm:px-8">
          <div className={cn("w-full has-[[data-auth-wide]]:max-w-xl compact-fields", wide ? "max-w-xl" : "max-w-[420px]")}>{children}</div>
        </main>
      </div>
    </div>
  )
}

/** Title and line under it, the way every auth page opens */
export function AuthTitle({ title, subtitle, icon, tone = "primary" }: { title: React.ReactNode; subtitle?: React.ReactNode; icon?: React.ReactNode; tone?: "primary" | "success" | "danger" }) {
  return (
    <div className="mb-7 grid gap-2">
      {icon && (
        <span className={cn("mb-2 grid size-12 place-items-center rounded-2xl [&_svg]:size-6", tone === "success" ? "bg-success-solid/10 text-success" : tone === "danger" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
          {icon}
        </span>
      )}
      <h1 className="text-[28px] leading-tight font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
    </div>
  )
}

/** "or sign in with email" line */
export function OrDivider({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {children}
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** The big button every auth page ends with */
export const authButton = "h-11 w-full shadow-[0_8px_20px_-8px] shadow-primary/60"

/** A link that can't be used (ran out, used, wrong) or a finished step: icon, words, one way forward */
export function AuthMessage({ icon, tone = "primary", title, text, action, note }: { icon: React.ReactNode; tone?: "primary" | "success" | "danger"; title: React.ReactNode; text: React.ReactNode; action?: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="grid">
      <AuthTitle icon={icon} tone={tone} title={title} subtitle={text} />
      <div className="grid gap-4">
        {action}
        {note && <p className="text-center text-[13px] leading-relaxed text-muted-foreground">{note}</p>}
      </div>
    </div>
  )
}

/** Spinner while a link is being opened */
export function AuthLoading({ label }: { label: string }) {
  return (
    <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground" role="status">
      <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> {label}
    </p>
  )
}
