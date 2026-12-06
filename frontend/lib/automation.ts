import { ENTITIES, EVENT_TRIGGERS, REPORTS, type Recipient, type ReminderDef, type ReminderField, type ReminderGroup, type ReminderSettings, type RuleDraft, type Step, type Trigger } from "@contracts/automation"

// Automation in the app: the rule list, the builder, the run log. Words for triggers and steps
// are worked out here so every screen says them the same way.

export * from "@contracts/automation"

export interface RuleRow {
  id: string
  name: string
  description: string | null
  ownerUserId: string
  owner: string | null
  trigger: Trigger
  triggerType: Trigger["type"]
  conditions: RuleDraft["conditions"]
  steps: Step[]
  status: "active" | "inactive"
  failStreak: number
  lastRunAt: string | null
  version: number
  createdAt: string
  runs30d: number
  failed30d: number
  webhook: { url: string } | null
  signingSecret: string | null
}

export interface Catalogue {
  entities: typeof ENTITIES
  events: typeof EVENT_TRIGGERS
  steps: { type: Step["type"]; label: string; needsRecord?: boolean }[]
  reports: typeof REPORTS
  templates: { key: string; name: string; description: string; roles: string[] }[]
  channels: { email: boolean; sms: boolean }
  limits: { activeRules: number; runsPerMonth: number; active: number; runsThisMonth: number }
  paused: boolean
}

export interface RunRow {
  id: string
  ruleId: string
  rule: string | null
  status: RunStatus
  recordType: string | null
  recordId: string | null
  trigger: "event" | "date" | "schedule" | "webhook"
  step: number
  attempts: number
  error: string | null
  nextAt: string
  at: string
  finishedAt: string | null
}

export type RunStatus = "queued" | "running" | "waiting" | "done" | "failed" | "skipped" | "cancelled"

export const RUN_STATUS: Record<RunStatus, { label: string; tone: string }> = {
  done: { label: "Done", tone: "border-emerald-500/50 text-emerald-700 dark:text-emerald-400" },
  failed: { label: "Failed", tone: "border-red-500/50 text-red-700 dark:text-red-400" },
  waiting: { label: "Waiting", tone: "border-amber-500/50 text-amber-700 dark:text-amber-400" },
  queued: { label: "Queued", tone: "border-primary/50 text-primary" },
  running: { label: "Running", tone: "border-primary/50 text-primary" },
  skipped: { label: "Skipped", tone: "border-border text-muted-foreground" },
  cancelled: { label: "Cancelled", tone: "border-border text-muted-foreground" },
}

export const TRIGGER_WORD: Record<RunRow["trigger"], string> = { event: "Event", date: "Date", schedule: "Schedule", webhook: "Web call" }

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
export const hourText = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`
export { WEEKDAYS }

/** "3 days before invoice due date · 10 AM" */
export function triggerText(t: Trigger): string {
  if (t.type === "event") return EVENT_TRIGGERS.find((e) => e.event === t.event)?.label ?? t.event
  if (t.type === "webhook") return "A web call arrives"
  if (t.type === "schedule") {
    const at = hourText(t.hour)
    if (t.every === "day") return `Every day · ${at}`
    if (t.every === "week") return `Every ${WEEKDAYS[t.weekday ?? 1]} · ${at}`
    return `Every month on day ${t.day ?? 1} · ${at}`
  }
  const def = ENTITIES[t.entity]
  const field = def.dates.find((d) => d.key === t.field)?.label.toLowerCase() ?? t.field
  const n = Math.abs(t.offsetDays)
  const when = t.offsetDays === 0 ? "On" : `${n} day${n === 1 ? "" : "s"} ${t.offsetDays < 0 ? "before" : "after"}`
  return `${when} ${def.label.toLowerCase()} ${field} · ${hourText(t.hour)}`
}

const STEP_WORD: Record<Step["type"], string> = {
  notify: "Notify",
  email: "Email",
  sms: "SMS",
  create_task: "Create task",
  assign: "Assign",
  update_field: "Change a field",
  wait: "Wait",
  webhook: "Web call",
  report: "Send list",
}
export const stepsText = (steps: Step[]) => [...new Set(steps.map((s) => STEP_WORD[s.type]))].join(" · ")

export interface Named {
  roles: { id: string; name: string }[]
  people: { id: string; name: string }[]
}

/** "Everyone in Sales Person", "The customer", "Priya Menon" */
export function recipientText(to: Recipient | { kind: "customer" } | { kind: "address"; address: string }, named: Named, entityOwner?: string): string {
  switch (to.kind) {
    case "record_owner":
      return entityOwner ?? "The record’s owner"
    case "rule_owner":
      return "The rule’s owner"
    case "customer":
      return "The customer"
    case "address":
      return to.address || "An email address"
    case "role":
      return `Everyone in ${named.roles.find((r) => r.id === to.roleId)?.name ?? "a role"}`
    case "user":
      return named.people.find((p) => p.id === to.userId)?.name ?? "A person"
  }
}

/** One line for a step, for the flow summary */
export function stepText(s: Step, named: Named, entityOwner?: string): string {
  switch (s.type) {
    case "notify":
      return `Notify ${recipientText(s.to, named, entityOwner).toLowerCase()}`
    case "email":
      return `Email ${recipientText(s.to, named, entityOwner).toLowerCase()}`
    case "sms":
      return "SMS the customer"
    case "create_task":
      return `Task for ${recipientText(s.assignTo, named, entityOwner).toLowerCase()}`
    case "assign":
      return `Assign by turns in ${named.roles.find((r) => r.id === s.roleId)?.name ?? "a role"}`
    case "update_field":
      return `Set ${s.field} to ${s.value}`
    case "wait":
      return s.hours % 24 === 0 ? `Wait ${s.hours / 24} day${s.hours === 24 ? "" : "s"}` : `Wait ${s.hours} hour${s.hours === 1 ? "" : "s"}`
    case "webhook":
      return `Web call to ${s.url.replace(/^https:\/\//, "").split("/")[0] || "an address"}`
    case "report":
      return `Send ${REPORTS.find((r) => r.key === s.report)?.label.toLowerCase() ?? "a list"}`
  }
}

/** A blank step of each kind */
export function blankStep(type: Step["type"], hasRecord: boolean): Step {
  const to: Recipient = hasRecord ? { kind: "record_owner" } : { kind: "rule_owner" }
  switch (type) {
    case "notify":
      return { type, to, title: "" }
    case "email":
      return { type, to: hasRecord ? { kind: "customer" } : to, subject: "", body: "" }
    case "sms":
      return { type, to: { kind: "customer" }, dltTemplateId: "", purpose: "transactional", body: "" }
    case "create_task":
      return { type, title: "", assignTo: to, dueInDays: 1, priority: "medium" }
    case "assign":
      return { type, roleId: "" }
    case "update_field":
      return { type, field: "", value: "" }
    case "wait":
      return { type, hours: 24 }
    case "webhook":
      return { type, url: "https://" }
    case "report":
      return { type, report: "overdue_invoices", to }
  }
}

// ── Auto reminders (the simple screen) ──

export interface ReminderRow {
  key: string
  group: ReminderGroup
  icon: ReminderDef["icon"]
  title: string
  description: string
  fields: ReminderField[]
  daysWord: "before" | "after" | null
  daysLabel: string | null
  words: string[]
  settings: ReminderSettings
  on: boolean
  ruleId: string | null
  summary: string
  lastSentAt: string | null
  blocked: string | null
  ownerName: string | null
}

export interface RemindersResponse {
  data: ReminderRow[]
  paused: boolean
  sms: boolean
  me: string
  roles: { id: string; name: string }[]
  usage: { sent: number; max: number }
}

export interface SentRow {
  id: string
  at: string
  what: string
  record: string | null
  to: string | null
  sent: boolean
  /** Ran, but there was nothing to send that day */
  quiet?: boolean
  reason: string | null
  fix: { label: string; href: string } | null
}

export interface ReminderPreview {
  record: string | null
  messages: { kind: "email" | "sms" | "notify" | "report"; to: string | null; text: string }[]
}
