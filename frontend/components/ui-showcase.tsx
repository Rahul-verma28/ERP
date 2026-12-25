"use client"

// Living reference for the ERP design system (docs/ui-overhaul). Every shared piece is shown in its
// variants and states. Mounted only at /ui-showcase, which is a 404 in production (app/ui-showcase/page.tsx).
import * as React from "react"
import { AlarmClock, IndianRupee, Inbox, LayoutGrid, List, Plus, Receipt, Trash2, Users } from "lucide-react"
import { CardHead, PageTitle, Progress, StatCards, TabBar, ViewSwitch } from "@/components/ui/blocks"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Switch } from "@/components/ui/switch"
import { Skeleton } from "@/components/ui/skeleton"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { NativeSelect } from "@/components/form"
import { EmptyState, StatusBadge } from "@/components/common"
import { NoResults } from "@/components/page-states"
import { Pill } from "@/components/page-parts"
import { cn } from "@/lib/utils"

// Literal class names so Tailwind generates them
const ROLE_CLASSES = [
  { name: "success", subtle: "bg-success-subtle", text: "text-success", solid: "bg-success-solid", border: "border-success-border" },
  { name: "warning", subtle: "bg-warning-subtle", text: "text-warning", solid: "bg-warning-solid", border: "border-warning-border" },
  { name: "danger", subtle: "bg-danger-subtle", text: "text-danger", solid: "bg-danger-solid", border: "border-danger-border" },
  { name: "info", subtle: "bg-info-subtle", text: "text-info", solid: "bg-info-solid", border: "border-info-border" },
  { name: "highlight", subtle: "bg-highlight-subtle", text: "text-highlight", solid: "bg-highlight-solid", border: "border-highlight-border" },
]
const TONES = ["slate", "blue", "emerald", "amber", "rose", "violet"] as const
const SIZES = [["xs", "text-xs"], ["sm", "text-sm"], ["base", "text-base"], ["lg", "text-lg"], ["xl", "text-xl"], ["2xl", "text-2xl"], ["3xl", "text-3xl"]] as const
const RADII = ["xs", "sm", "md", "lg", "xl", "2xl", "3xl", "full"] as const
const RADIUS_CLASS: Record<(typeof RADII)[number], string> = {
  xs: "rounded-xs", sm: "rounded-sm", md: "rounded-md", lg: "rounded-lg", xl: "rounded-xl", "2xl": "rounded-2xl", "3xl": "rounded-3xl", full: "rounded-full",
}
const Z = ["raised (1)", "popover (60)", "tooltip (100)"]
const STATUSES = ["draft", "sent", "accepted", "declined", "overdue", "paid", "partially_paid", "cancelled"]

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="grid gap-3">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  )
}

function PageBlocks() {
  const [tab, setTab] = React.useState<"all" | "due" | "paid">("all")
  const [view, setView] = React.useState<"table" | "cards">("table")
  return (
    <div className="grid w-full gap-4">
      <PageTitle as="h2" title="Customers" description="Everyone you sell to, with what they owe." actions={<><ViewSwitch label="View" value={view} onChange={setView} options={[{ key: "table", label: "Table", icon: List }, { key: "cards", label: "Cards", icon: LayoutGrid }]} /><Button><Plus /> Add customer</Button></>} />
      <StatCards items={[
        { label: "Customers", value: "128", icon: Users },
        { label: "To collect", value: "₹51,500.00", icon: IndianRupee, color: "amber", hint: "14 bills" },
        { label: "Overdue", value: "₹38,700.00", icon: AlarmClock, color: "rose" },
      ]} />
      <TabBar label="Bills" value={tab} onChange={setTab} tabs={[{ key: "all", label: "All", count: 24 }, { key: "due", label: "To pay", count: 6 }, { key: "paid", label: "Paid" }]} />
      <div className="ui-surface grid gap-3 p-5">
        <CardHead icon={Receipt} title="Collected this month" description="Against the target" />
        <Progress value={64} color="emerald" label="Collected this month" />
      </div>
    </div>
  )
}

export function UiShowcase() {
  const [on, setOn] = React.useState(true)
  const [agree, setAgree] = React.useState(false)
  return (
    <div className="mx-auto grid max-w-5xl gap-10 py-6">
      <header className="grid gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">ERP design system</h1>
        <p className="text-sm text-muted-foreground">Every shared component in its variants and states. Switch the theme in the top bar to check light and dark.</p>
      </header>

      <Section title="Status colours" note="Meaning, not decoration. Each role has text, a tint, a solid fill and an outline.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {ROLE_CLASSES.map((r) => (
            <div key={r.name} className="grid gap-2 rounded-xl border p-3">
              <span className="text-sm font-semibold capitalize">{r.name}</span>
              <div className={cn("rounded-md px-2 py-1 text-xs", r.subtle, r.text)}>Text on tint</div>
              <div className={cn("rounded-md px-2 py-1 text-xs text-primary-foreground", r.solid)}>Solid fill</div>
              <div className={cn("rounded-md border px-2 py-1 text-xs", r.border)}>Outline</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type ramp" note="12 / 14 / 16 / 18 / 20 / 24 / 30. Numbers use tabular figures.">
        <div className="grid gap-2">
          {SIZES.map(([name, cls]) => (
            <p key={name} className={cn(cls, "tabular-nums")}>
              <span className="mr-3 font-mono text-xs text-muted-foreground">{name}</span>₹1,93,800.00 Quotation
            </p>
          ))}
        </div>
      </Section>

      <Section title="Radius and stacking" note="Radius from the scale; overlays use one z-index order.">
        <div className="flex flex-wrap items-end gap-3">
          {RADII.map((r) => (
            <div key={r} className={cn("grid size-14 place-items-center border bg-muted text-xs", RADIUS_CLASS[r])}>{r}</div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">Overlay order: {Z.join(" < ")}.</p>
      </Section>

      <Section title="Page blocks" note="Every page is built from these: title, number cards, tabs, view switch, card heading and progress bar.">
        <PageBlocks />
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          {(["default", "outline", "secondary", "ghost", "destructive", "link"] as const).map((v) => (
            <Button key={v} variant={v}>{v}</Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm">Small</Button>
          <Button>Default</Button>
          <Button size="lg">Large</Button>
          <Button size="icon" aria-label="Add">
            <Plus />
          </Button>
          <Button disabled>Disabled</Button>
          <Button variant="destructive" size="sm">
            <Trash2 /> Delete
          </Button>
        </div>
      </Section>

      <Section title="Status pills" note="One Pill for every status. StatusBadge maps a status word to its tone.">
        <div className="flex flex-wrap gap-2">
          {TONES.map((t) => (
            <Pill key={t} color={t} dot>{t}</Pill>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
      </Section>

      <Section title="Form controls" note="Labels sit above fields; helper text under them; errors replace the helper text.">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Customer name</span>
            <Input placeholder="e.g. Agrawal Sweets" />
            <span className="text-xs text-muted-foreground">Shown on invoices</span>
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">State</span>
            <NativeSelect defaultValue="">
              <option value="">Choose a state</option>
              <option value="MH">Maharashtra</option>
              <option value="DL">Delhi</option>
            </NativeSelect>
          </label>
          <label className="grid gap-1.5 text-sm sm:col-span-2">
            <span className="font-medium">Notes</span>
            <Textarea rows={3} placeholder="Anything the team should know" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} /> Send a copy to the customer
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={on} onCheckedChange={setOn} /> Active
          </label>
        </div>
      </Section>

      <Section title="Cards and alerts">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Card title</CardTitle>
              <CardDescription>Supporting line in muted text</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">Body content sits on the card surface.</CardContent>
          </Card>
          <div className="grid content-start gap-3">
            <Alert>
              <AlertTitle>Heads up</AlertTitle>
              <AlertDescription>Use an alert for something the person must read before continuing.</AlertDescription>
            </Alert>
            <Badge variant="outline">Outline badge</Badge>
          </div>
        </div>
      </Section>

      <Section title="States">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border">
            <EmptyState icon={Inbox} title="No quotations yet" description="Create the first one to send a rate to a customer." action={<Button size="sm"><Plus /> New quotation</Button>} />
          </div>
          <div className="rounded-2xl border">
            <NoResults filters={["Status: Sent"]} onClear={() => undefined} />
          </div>
        </div>
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">Loading uses skeletons that match the final layout.</p>
          <div className="grid gap-2 rounded-xl border p-4">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
      </Section>
    </div>
  )
}
