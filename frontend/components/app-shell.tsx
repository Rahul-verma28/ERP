"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"
import { Bell, Check, ChevronDown, ChevronsUpDown, CreditCard, Lock, LogOut, Menu, Settings, UserRound, X, type LucideIcon } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { DASHBOARD_NAV, HRM_NAV, MODULE_NAV, MODULE_SUBS, NAV_SECTIONS, PERFORMANCE_NAV, POS_NAV, PURCHASE_NAV, RECRUITMENT_NAV, SALES_NAV, USER_NAV, type NavEntry, type SubNav } from "@/lib/nav"
import { ReadOnlyBanner, ViewOnlyTag } from "@/components/page-states"
import { CommandPalette } from "@/components/command-palette"
import { AskButton } from "@/components/ai/ask-panel"
import { SidePanel } from "@/components/side-panel"
import { ThemeSwitch } from "@/components/workspace-branding"
import type { ModuleKey } from "@/lib/types"
import { formatDateTime, initials } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useApi } from "@/lib/use-api"
import { BreadcrumbProvider, Breadcrumbs } from "@/components/breadcrumbs"
import { WorkspaceGate } from "@/components/workspace-gate"

export function NavLink({ href, active, children, onClick }: { href: string; active: boolean; children: React.ReactNode; onClick?: () => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
        active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
      )}
    >
      {children}
    </Link>
  )
}

/** Every link in a menu, folders opened up */
const flatSubs = (subs: SubNav[]): SubNav[] => subs.flatMap((s) => (s.children ? flatSubs(s.children) : [s]))

/** The plan module a menu link belongs to: its permission's module, else the menu's own */
const GROUP_MODULE: Record<string, string> = { pos: "billing", purchase: "inventory", hrm: "hr", performance: "hr", recruitment: "hr", users: "tenant", salesgroup: "sales" }
const subModule = (groupId: string, s: SubNav) => s.permission?.split(".")[0] ?? GROUP_MODULE[groupId] ?? groupId

/** Every menu link with the module it belongs to, to tell which module a page is in */
const ALL_LINKS: { href: string; also: string[]; module: string }[] = [
  ...SALES_NAV.subs.map((s) => ["salesgroup", s] as const),
  ...POS_NAV.subs.map((s) => ["pos", s] as const),
  ...PURCHASE_NAV.subs.map((s) => ["purchase", s] as const),
  ...[HRM_NAV, PERFORMANCE_NAV, RECRUITMENT_NAV].flatMap((g) => g.subs.map((s) => ["hrm", s] as const)),
  ...(Object.entries(MODULE_SUBS) as [string, SubNav[]][]).flatMap(([k, subs]) => subs.map((s) => [k, s] as const)),
].flatMap(([g, s]) => flatSubs([s]).map((l) => ({ href: l.href.split("?")[0], also: l.also ?? [], module: subModule(g, l) })))

/** The module the page at this path belongs to (the longest matching menu link wins) */
export function moduleForPath(pathname: string): string | null {
  const hit = ALL_LINKS.flatMap((l) => [l.href, ...l.also].filter((p) => pathname === p || pathname.startsWith(`${p}/`)).map((p) => ({ module: l.module, len: p.length }))).sort((a, b) => b.len - a.len)[0]
  return hit?.module ?? /^\/app\/m\/([a-z]+)/.exec(pathname)?.[1] ?? null
}

const subLinkClass = (active: boolean) => cn("rounded-lg px-2.5 py-1.5 text-[13.5px] text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground", active && "bg-sidebar-accent font-semibold text-sidebar-accent-foreground")

/** A folder inside a menu (Attendance → Attendances, Shifts): open while you are inside it */
/** A link in a module menu, with the view-only eye when its module is view only on the plan */
function SubLink({ s, activeHref, onNavigate, viewOnly }: { s: SubNav; activeHref: string | null; onNavigate?: () => void; viewOnly?: boolean }) {
  return (
    <Link href={s.href} onClick={onNavigate} aria-current={s.href === activeHref ? "page" : undefined} className={cn(subLinkClass(s.href === activeHref), "flex items-center gap-2")}>
      <span className="flex-1 truncate">{s.label}</span>
      {viewOnly && <ViewOnlyTag variant="icon" />}
    </Link>
  )
}

function NavFolder({ sub, activeHref, onNavigate, viewOnly }: { sub: SubNav; activeHref: string | null; onNavigate?: () => void; viewOnly?: (s: SubNav) => boolean }) {
  const inside = flatSubs(sub.children ?? []).some((c) => c.href === activeHref)
  const [open, setOpen] = React.useState(inside)
  const shown = open || inside
  return (
    <div>
      <button type="button" onClick={() => setOpen(!shown)} aria-expanded={shown} className={cn("flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[13.5px] text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground", inside && "font-medium text-sidebar-foreground")}>
        <span className="flex-1 truncate">{sub.label}</span>
        <ChevronDown className={cn("size-3.5 transition-transform duration-200", shown && "rotate-180")} />
      </button>
      {shown && (
        <div className="grid gap-px py-0.5 pl-3">
          {(sub.children ?? []).map((c) => <SubLink key={c.href} s={c} activeHref={activeHref} onNavigate={onNavigate} viewOnly={viewOnly?.(c)} />)}
        </div>
      )}
    </div>
  )
}

/** A module with sub-modules: opens in place, and shows where you are */
function NavGroup({ id, label, icon: Icon, subs, open, onToggle, activeHref, onNavigate, viewOnly }: { id: string; label: string; icon: LucideIcon; subs: SubNav[]; open: boolean; onToggle: (id: string) => void; activeHref: string | null; onNavigate?: () => void; viewOnly?: (s: SubNav) => boolean }) {
  const inside = flatSubs(subs).some((s) => s.href === activeHref)
  // The whole menu is view only: one eye on the menu; only some pages: an eye on each of those
  const leaves = flatSubs(subs)
  const allViewOnly = !!viewOnly && leaves.length > 0 && leaves.every(viewOnly)
  const linkViewOnly = allViewOnly ? undefined : viewOnly
  return (
    <div>
      <button
        type="button"
        onClick={() => onToggle(id)}
        aria-expanded={open}
        className={cn("flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground", inside && "bg-sidebar-accent font-medium text-sidebar-accent-foreground")}
      >
        <Icon className="size-4" />
        <span className="flex-1 truncate">{label}</span>
        {allViewOnly && <ViewOnlyTag variant="icon" />}
        <ChevronDown className={cn("size-4 transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div className="ui-rise grid gap-px py-1 pl-8">
          {subs.map((s) => s.children
            ? <NavFolder key={s.label} sub={s} activeHref={activeHref} onNavigate={onNavigate} viewOnly={linkViewOnly} />
            : <SubLink key={s.href} s={s} activeHref={activeHref} onNavigate={onNavigate} viewOnly={linkViewOnly?.(s)} />)}
        </div>
      )}
    </div>
  )
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname()
  const { me, canView, can, term, lockOf } = useAuth()
  const isAdmin = can("tenant.billing.view") || can("tenant.member.view")
  // Sections the person folded: kept per browser; the server renders none folded
  const foldedRaw = React.useSyncExternalStore(subscribeFolded, () => localStorage.getItem(SECTIONS_KEY) ?? "[]", () => "[]")
  const closedSections = React.useMemo<string[]>(() => {
    try {
      return JSON.parse(foldedRaw)
    } catch {
      return []
    }
  }, [foldedRaw])
  const toggleSection = (label: string) => {
    const next = closedSections.includes(label) ? closedSections.filter((x) => x !== label) : [...closedSections, label]
    localStorage.setItem(SECTIONS_KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(SECTIONS_KEY))
  }
  // Links the person may open; a folder stays only if something inside it does
  const allowed = (subs: SubNav[]): SubNav[] => subs.map((s) => (s.children ? { ...s, children: allowed(s.children) } : s)).filter((s) => (s.children ? s.children.length > 0 : !s.permission || can(s.permission)))
  const hrOn = me?.modules?.hr?.status !== "inactive"
  const hrGroups = { hrm: HRM_NAV, performance: PERFORMANCE_NAV, recruitment: RECRUITMENT_NAV } as const
  const hrSubs = (k: keyof typeof hrGroups) => (hrOn ? allowed(hrGroups[k].subs) : [])
  const purchase = me?.modules?.inventory?.status === "inactive" ? [] : allowed(PURCHASE_NAV.subs)
  const users = allowed(USER_NAV.subs)
  // POS lives in Billing; it shows while Billing is on
  const posSubs = me?.modules?.billing?.status === "inactive" ? [] : allowed(POS_NAV.subs)
  // Each Sales page belongs to the module its permission names (crm, sales or billing)
  const sales = allowed(SALES_NAV.subs).filter((s) => me?.modules?.[s.permission!.split(".")[0] as ModuleKey]?.status !== "inactive")
  const moduleSubs = (key: ModuleKey) => (me?.modules?.[key]?.status === "inactive" ? [] : allowed(MODULE_SUBS[key] ?? []))

  // The group holding this page is open until someone toggles another one
  const groups: [string, SubNav[]][] = [["users", users], ["salesgroup", sales], ["pos", posSubs], ["purchase", purchase], ...(Object.keys(hrGroups) as (keyof typeof hrGroups)[]).map((k) => [k, hrSubs(k)] as [string, SubNav[]]), ...MODULE_NAV.map((m) => [m.key, moduleSubs(m.key)] as [string, SubNav[]])]
  // A link owns its own path and any listed in `also`; the longest matching path wins
  const matches = groups.flatMap(([id, subs]) => flatSubs(subs).flatMap((s) => [s.href.split("?")[0], ...(s.also ?? [])].filter((p) => pathname === p || pathname.startsWith(`${p}/`)).map((p) => ({ id, href: s.href, len: p.length }))))
  const current = matches.sort((a, b) => b.len - a.len)[0] ?? null
  const [toggled, setToggled] = React.useState<{ page: string | null; id: string | null } | null>(null)
  const page = current?.id ?? null
  const openId = toggled && toggled.page === page ? toggled.id : page
  const toggle = (id: string) => setToggled({ page, id: openId === id ? null : id })
  const group = (id: string, label: string, icon: LucideIcon, subs: SubNav[]) => {
    if (!subs.length) return null
    const viewOnly = (s: SubNav) => me?.modules?.[subModule(id, s) as ModuleKey]?.status === "read_only"
    return <NavGroup key={id} id={id} label={label} icon={icon} subs={subs} open={openId === id} onToggle={toggle} activeHref={current?.href ?? null} onNavigate={onNavigate} viewOnly={viewOnly} />
  }

  const entry = (e: NavEntry): React.ReactNode => {
    if (e === "dashboard")
      return (
        <NavLink key={e} href="/app" active={pathname === "/app"} onClick={onNavigate}>
          <DASHBOARD_NAV.icon className="size-4" /> {DASHBOARD_NAV.label}
        </NavLink>
      )
    if (e === "salesgroup") return group("salesgroup", SALES_NAV.label, SALES_NAV.icon, sales)
    if (e === "pos") {
      // Held back by the plan: admins still see it, locked, so they know it exists and can upgrade
      if (!posSubs.length && isAdmin && lockOf("billing.pos.view"))
        return (
          <NavLink key={e} href="/app/m/pos" active={pathname.startsWith("/app/m/pos")} onClick={onNavigate}>
            <POS_NAV.icon className="size-4" />
            <span className="flex-1 truncate">{POS_NAV.label}</span>
            <Lock className="size-3.5 text-muted-foreground" aria-label="Not in your plan" />
          </NavLink>
        )
      return group("pos", POS_NAV.label, POS_NAV.icon, posSubs)
    }
    if (e === "purchase") return group("purchase", PURCHASE_NAV.label, PURCHASE_NAV.icon, purchase)
    if (e === "users") return group("users", USER_NAV.label, USER_NAV.icon, users)
    if (e in hrGroups) { const g = hrGroups[e as keyof typeof hrGroups]; return group(e, g.label, g.icon, hrSubs(e as keyof typeof hrGroups)) }
    if (e === "plan")
      return can("tenant.billing.view") ? (
        <NavLink key={e} href="/app/billing" active={pathname.startsWith("/app/billing")} onClick={onNavigate}>
          <CreditCard className="size-4" /> Plan & billing
        </NavLink>
      ) : null
    if (e === "settings")
      return can("tenant.settings.view") ? (
        <NavLink key={e} href="/app/settings" active={pathname === "/app/settings" || (pathname.startsWith("/app/settings") && !users.some((u) => pathname.startsWith(u.href)))} onClick={onNavigate}>
          <Settings className="size-4" /> Settings
        </NavLink>
      ) : null
    const m = MODULE_NAV.find((x) => x.key === e)
    if (!m) return null
    const ent = me?.modules?.[m.key]
    // Locked modules are shown to admins as an upgrade prompt; hidden for everyone else
    if (!canView(m.key) && !(isAdmin && ent?.status === "inactive")) return null
    const label = m.termKey ? term(m.termKey, m.label) : m.label
    const subs = moduleSubs(m.key)
    if (subs.length > 0) return group(m.key, label, m.icon, subs)
    // A module with its own pages, none of which this role may open: nothing to show
    if (MODULE_SUBS[m.key] && ent?.status !== "inactive") return null
    return (
      <NavLink key={m.key} href={`/app/m/${m.key}`} active={pathname.startsWith(`/app/m/${m.key}`)} onClick={onNavigate}>
        <m.icon className="size-4" />
        <span className="flex-1 truncate">{label}</span>
        {ent?.status === "inactive" && <Lock className="size-3.5 text-muted-foreground" aria-label="Not in your plan" />}
        {ent?.status === "read_only" && <ViewOnlyTag variant="icon" />}
      </NavLink>
    )
  }

  const sections = NAV_SECTIONS.map((s) => ({ label: s.label, items: s.entries.map(entry).filter(Boolean) })).filter((s) => s.items.length > 0)

  return (
    <>
      <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 pt-1" aria-label="Main">
        {sections.map((s) => {
          const folded = closedSections.includes(s.label)
          return (
            <div key={s.label} className="grid gap-0.5 pt-3">
              <button
                type="button"
                onClick={() => toggleSection(s.label)}
                aria-expanded={!folded}
                className="flex w-full items-center justify-between rounded-md px-3 pb-1 text-left text-[11px] font-semibold tracking-[.06em] text-sidebar-foreground/55 uppercase transition-colors hover:text-sidebar-foreground"
              >
                <span>{s.label}</span>
                <ChevronDown className={cn("size-3.5 transition-transform duration-200", folded && "-rotate-90")} />
              </button>
              {!folded && s.items}
            </div>
          )
        })}
        {!sections.length && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
      </nav>
    </>
  )
}

const SECTIONS_KEY = "ahead.sidebar.folded"
const subscribeFolded = (cb: () => void) => {
  window.addEventListener("storage", cb)
  window.addEventListener(SECTIONS_KEY, cb)
  return () => {
    window.removeEventListener("storage", cb)
    window.removeEventListener(SECTIONS_KEY, cb)
  }
}

/** The product's own mark and name, at the top of the menu */
export function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2 pt-1 pb-2">
      <Image src="/icon.svg" alt="" width={32} height={32} unoptimized className="size-8 rounded-xl" />
      <span className="text-[15px] font-bold tracking-tight">AHEAD ERP</span>
    </div>
  )
}

/** The signed-in person and their role, at the foot of the menu */
export function UserCard() {
  const { me } = useAuth()
  if (!me) return null
  return (
    <div className="flex items-center gap-2.5 border-t border-sidebar-border p-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">{initials(me.user.name)}</span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{me.user.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{me.role?.name}</span>
      </span>
    </div>
  )
}

/** One menu to move between the person's businesses */
export function WorkspaceSwitcher() {
  const { me, switchTenant } = useAuth()
  const router = useRouter()
  if (!me) return null
  if (!me.tenant) return null
  const title = me.tenant.name
  const go = async (fn: () => Promise<void>, href: string) => {
    try {
      await fn()
      router.push(href)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 rounded-2xl px-2 py-1.5 text-left hover:bg-muted">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary text-xs font-bold text-primary-foreground">
          {initials(title)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{title}</span>
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {me.memberships.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel>Your businesses</DropdownMenuLabel>
            {me.memberships.map((m) => {
              const current = m.tenantId === me.tenant?.id
              return (
                <DropdownMenuItem key={m.tenantId} onClick={() => !current && go(() => switchTenant(m.tenantId), "/app")}>
                  <span className="flex-1 truncate">{m.name}</span>
                  {current && <Check className="size-4" />}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface NotificationList {
  data: { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }[]
  unread: number
}

function Notifications() {
  const router = useRouter()
  const { data, reload } = useApi<NotificationList>("/notifications")
  // Check for new ones every minute and when you come back to the tab
  React.useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && void reload().catch(() => undefined)
    const t = setInterval(refresh, 60_000)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      clearInterval(t)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [reload])
  const [panel, setPanel] = React.useState(false)
  const open = async (n: NotificationList["data"][number]) => {
    setPanel(false)
    if (!n.readAt) await api.post("/notifications/read", { id: n.id }).then(reload).catch(() => undefined)
    if (n.link) router.push(n.link)
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPanel(true)
          void reload()
        }}
        className={buttonVariants({ variant: "ghost", size: "icon", className: "relative" })}
        aria-label={data?.unread ? `${data.unread} unread notifications` : "Notifications"}
      >
        <Bell className="size-4" />
        {!!data?.unread && <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-white tabular-nums">{data.unread > 9 ? "9+" : data.unread}</span>}
      </button>
      <SidePanel
        open={panel}
        onOpenChange={setPanel}
        title="Notifications"
        action={!!data?.unread && <Button variant="ghost" size="sm" onClick={() => api.post("/notifications/read").then(reload)}>Mark all read</Button>}
      >
        {!data?.data.length ? (
          <p className="px-5 py-12 text-center text-muted-foreground">You&apos;re all caught up.</p>
        ) : (
          <ul className="divide-y">
            {data.data.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => void open(n)} className="grid w-full gap-0.5 px-5 py-3.5 text-left transition-colors hover:bg-muted/60">
                  <span className={cn("flex items-center gap-2 text-[13.5px]", !n.readAt && "font-semibold")}>
                    {!n.readAt && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                    {n.title}
                  </span>
                  {n.body && <span className="text-xs text-muted-foreground">{n.body}</span>}
                  <span className="text-[11px] text-muted-foreground">{formatDateTime(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </SidePanel>
    </>
  )
}

export function UserMenu() {
  const { me, signOut } = useAuth()
  const router = useRouter()
  if (!me) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full" aria-label="Account menu">
        <Avatar>
          {me.user.avatarUrl && <AvatarImage src={me.user.avatarUrl} alt="" />}
          <AvatarFallback>{initials(me.user.name)}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <span className="block truncate text-sm font-medium text-foreground">{me.user.name}</span>
            <span className="block truncate text-xs font-normal">{me.user.email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => router.push("/app/account")}>
          <UserRound className="size-4" /> My account
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={async () => {
            await signOut()
            router.replace("/login")
          }}
        >
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Banners() {
  const { me, can } = useAuth()
  const [sent, setSent] = React.useState(false)
  if (!me?.tenant) return null
  const sub = me.subscription
  return (
    <div className="grid gap-px">
      {sub?.status === "trialing" && sub.daysLeft !== null && sub.daysLeft <= 7 && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary px-4 py-2 text-center text-sm text-primary-foreground">
          <span>
            {sub.daysLeft === 0 ? "Your trial ends today." : `${sub.daysLeft} day${sub.daysLeft === 1 ? "" : "s"} left in your free trial.`} Your data stays safe either way.
          </span>
          {can("tenant.billing.view") && (
            <Link href="/app/billing" className="font-semibold underline underline-offset-4">
              See plans
            </Link>
          )}
        </div>
      )}
      {sub?.status === "incomplete" && (
        <div className="bg-primary px-4 py-2 text-center text-sm text-primary-foreground">
          Your workspace is ready. Modules open as soon as your payment to AHEAD is received — set up your team and settings meanwhile.
        </div>
      )}
      {sub?.status === "past_due" && (
        <div className="bg-destructive px-4 py-2 text-center text-sm text-white">
          Your last payment failed. Update your payment method to keep paid modules active.
        </div>
      )}
      {sub?.status === "free" && Object.values(me.modules ?? {}).some((m) => m.status === "read_only") && (
        <div className="bg-muted px-4 py-2 text-center text-sm">
          You&apos;re on the Free plan. Paid modules are view only: your data stays and can be exported anytime.{" "}
          {can("tenant.billing.view") && (
            <Link href="/app/billing" className="font-medium underline underline-offset-4">
              Upgrade to restore it
            </Link>
          )}
        </div>
      )}
      {me.security.mfaRequired && !me.security.mfaEnabled && me.security.deadline && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100" role="status">
          <span>
            {me.security.requiredBy[0]} requires two-step verification. Set it up within <strong>{daysUntil(me.security.deadline)}</strong> to keep access.
          </span>
          <Link href="/app/account/two-step" className="font-semibold underline underline-offset-4">
            Set up now
          </Link>
        </div>
      )}
      {!me.user.emailVerified && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <span>Please verify {me.user.email}. Verification is needed before your first payment.</span>
          <button
            className="font-semibold underline underline-offset-4 disabled:no-underline disabled:opacity-70"
            disabled={sent}
            onClick={() =>
              api
                .post("/auth/email/resend")
                .then(() => {
                  setSent(true)
                  toast.success("Verification email sent.")
                })
                .catch((e) => toast.error(errorMessage(e)))
            }
          >
            {sent ? "Email sent" : "Resend link"}
          </button>
        </div>
      )}
    </div>
  )
}

const daysUntil = (iso: string) => {
  const d = Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000))
  return d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"}`
}

/** Settings and My account draw their own side menu edge to edge (wireframes X1, A1). */
const FULL_BLEED = /^\/app\/(settings|account)(\/|$)/

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false)
  const fullBleed = FULL_BLEED.test(usePathname())
  return (
    <BreadcrumbProvider>
    <div className="flex min-h-svh flex-col">
      <Banners />
      <div className="flex flex-1">
        <aside className="sticky top-0 hidden h-svh w-[272px] shrink-0 border-r border-sidebar-border bg-sidebar lg:block">
          <div className="flex h-full flex-col overflow-hidden">
            <div className="p-3 pb-1">
              <Brand />
              <WorkspaceSwitcher />
            </div>
            <Sidebar />
            <UserCard />
          </div>
        </aside>

        {mobileOpen && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <div className="absolute inset-0 bg-black/30" onClick={() => setMobileOpen(false)} />
            <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-sidebar shadow-xl">
              <div className="border-b p-3">
                <div className="flex items-center justify-between">
                  <Brand />
                  <Button variant="ghost" size="icon" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
                    <X className="size-4" />
                  </Button>
                </div>
                <WorkspaceSwitcher />
              </div>
              <Sidebar onNavigate={() => setMobileOpen(false)} />
              <UserCard />
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-card px-4">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
              <Menu className="size-4" />
            </Button>
            <CommandPalette />
            <div className="flex-1" />
            <AskButton />
            <ThemeSwitch />
            <Notifications />
            <UserMenu />
          </header>
          <main className={cn("w-full flex-1", fullBleed ? "flex min-w-0 flex-col" : "px-4 py-5 sm:px-6")}>
            {!fullBleed && <Breadcrumbs />}
            <ReadOnlyNotice />
            <WorkspaceGate>{children}</WorkspaceGate>
          </main>
        </div>
      </div>
    </div>
    </BreadcrumbProvider>
  )
}

export function PageHeader({ title, description, actions }: { title: React.ReactNode; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[26px] leading-tight font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

/** Banner on a module that became read-only after the trial (wireframe 0.4). */
function ReadOnlyNotice() {
  const pathname = usePathname()
  const { me, can } = useAuth()
  const key = moduleForPath(pathname) as ModuleKey | null
  if (!key || me?.modules?.[key]?.status !== "read_only") return null
  const nav = MODULE_NAV.find((m) => m.key === key)
  return <ReadOnlyBanner name={nav?.label ?? "This module"} canUpgrade={can("tenant.billing.view")} />
}
