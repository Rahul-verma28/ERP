import { AI_FEATURES, type AiFeature, type AiQuality } from "@contracts/ai"
import { ApiError, authHeader, refreshAccessToken } from "@/lib/api"

// AI in the app: Settings › AI, the credit wallet and usage, and a streamed answer from the gateway.

export { AI_FEATURES }
export type { AiFeature, AiQuality }

export const FEATURE_TEXT: Record<AiFeature, { label: string; hint: string }> = {
  assistant: { label: "Ask AHEAD", hint: "Questions about your business, typed or spoken" },
  capture: { label: "Document capture", hint: "A bill photo becomes a draft bill" },
  search: { label: "Smart search", hint: "Find records by what they mean" },
  voice: { label: "Voice", hint: "Speak in English, Hindi or Hinglish" },
  insights: { label: "Daily digest", hint: "An 8 AM summary for the owner" },
  drafting: { label: "Writing help", hint: "Payment reminders, replies, descriptions" },
}

export interface AiSettings {
  enabled: boolean
  consentedAt: string | null
  features: Partial<Record<AiFeature, boolean>>
  quality: AiQuality
  allowFreeModels: boolean
  hideAmounts: boolean
  indiaOnly: boolean
  historyDays: 30 | 90 | 365
  personCapPct: number
  alerts: boolean
  version: number
}

export interface AiWallet {
  period: string
  allowance: number
  used: number
  reserved: number
  left: number
  /** The plan's credits this month, and extra credits on top (bought or given; they don't expire) */
  plan: { allowance: number; left: number }
  extra: { available: number; left: number }
  mine: { used: number; cap: number }
}

export interface AiSettingsResponse {
  settings: AiSettings
  plan: { creditsPerMonth: number; extraCredits: number; features: AiFeature[]; qualities: AiQuality[]; byok: boolean }
  quality: AiQuality
  wallet: AiWallet
  notice: { version: string; text: string }
  /** Credits a usual question and bill cost with today's models; null when no model does it */
  typical: { question: number | null; bill: number | null }
  routingVersion: number
}

export const credits = (n: number) => `${n} credit${n === 1 ? "" : "s"}`
/** "about 2 credits a question or bill" */
export function creditsEach({ question: q, bill: b }: AiSettingsResponse["typical"]) {
  if (q !== null && b !== null && q !== b) return `about ${credits(q)} a question, ${credits(b)} a bill`
  if (q !== null) return `about ${credits(q)} a question${b === null ? "" : " or bill"}`
  return b === null ? "charged by the length of the answer" : `about ${credits(b)} a bill`
}

export interface QuotaRule {
  id?: string
  roleId?: string | null
  userId?: string | null
  perPerson: boolean
  monthlyCap: number
}

export interface AiPerson {
  userId: string
  name: string
  role: { id: string; name: string }
  /** Owner or Admin: no limit unless one is set for them */
  manager: boolean
  used: number
}

/** This credit period's use, by person and by feature */
export interface AiMonthUse {
  period: string
  people: AiPerson[]
  automations: number
  left: number
  features: { feature: AiFeature | "test"; credits: number; times: number }[]
}

/** Extra credits: who bills them, the price, and what is waiting (from the AHEAD Console) */
export interface ExtraCredits {
  billedBy: { kind: "ahead" } | { kind: "partner"; name: string }
  /** Credits can be added now (the plan is running) */
  open: boolean
  unitPaise: number
  order: { id: string; credits: number; totalPaise: number; expiresAt: string } | null
  ask: { credits: number; askedBy: string; askedAt: string } | null
}

export interface UsageRow {
  id: string
  at: string
  person: string | null
  userId: string | null
  feature: AiFeature | "test"
  quality: AiQuality
  model: string | null
  credits: number
  status: "running" | "ok" | "failed" | "cancelled"
  ms: number | null
  tokensIn: number
  tokensOut: number
  traceId: string
  error: string | null
}

/** The day the credit period after this one starts ("24 Dec") */
export function resetsOn(periodStart: string) {
  const [y, m, d] = periodStart.split("-").map(Number)
  const next = new Date(Date.UTC(y, m, d))
  return next.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })
}

/** "or/gpt-oss-120b" → "gpt-oss-120b" */
export const modelName = (key: string | null) => (key ? key.replace(/^[a-z0-9]+\//i, "") : "—")

export interface StreamDone {
  requestId: string
  traceId: string
  credits: number
  model: string
}

/**
 * POST to a streamed AI endpoint (server-sent events): each `token` goes to onToken, `done`
 * resolves. A refusal before the answer starts comes back as a normal API error.
 */
export async function streamAi(path: string, body: unknown, onToken: (t: string) => void, signal?: AbortSignal, retried = false): Promise<StreamDone> {
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", ...authHeader() }, body: JSON.stringify(body ?? {}), signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError(0, "NETWORK", "Can't reach the server. Check your connection and try again.")
  }
  if (res.status === 401 && !retried && (await refreshAccessToken())) return streamAi(path, body, onToken, signal, true)
  if (!res.ok || !res.body) {
    const json = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null
    throw new ApiError(res.status, json?.error?.code ?? "INTERNAL", json?.error?.message ?? "AI could not answer just now.", json?.error?.details)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut: number
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      const event = /^event: (.+)$/m.exec(block)?.[1]
      const data = /^data: (.+)$/m.exec(block)?.[1]
      if (!event || !data) continue
      const payload = JSON.parse(data) as { t?: string; message?: string } & StreamDone
      if (event === "token" && payload.t) onToken(payload.t)
      else if (event === "done") return payload
      else if (event === "error") throw new ApiError(503, "PROVIDER_UNAVAILABLE", payload.message ?? "AI could not answer just now.")
    }
  }
  throw new ApiError(503, "PROVIDER_UNAVAILABLE", "The answer stopped before it finished. No extra credits were used.")
}

// ── Ask AHEAD ──

export interface ChatSource {
  label: string
  link: string
}

export interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  sources: ChatSource[]
  verified: boolean | null
  unverified: string[]
  credits: number
  feedback: "up" | "down" | null
  createdAt: string
}

export interface ChatDone {
  messageId: string
  conversationId: string
  answer: string
  credits: number
  verified: boolean
  unverified: string[]
  sources: ChatSource[]
}

export interface AskStatus {
  available: boolean
  inPlan: boolean
  enabled: boolean
  featureOn: boolean
  /** Credits a usual question and bill cost with today's models */
  typical: AiSettingsResponse["typical"]
  /** Bill capture and smart search are on for this business */
  capture: boolean
  search: boolean
  /** Voice: AHEAD's speech model ("server"), the browser's own speech ("browser"), or off */
  voice: "server" | "browser" | null
  /** Morning summary and writing help are on for this business */
  summary: boolean
  writing: boolean
  /** Credits this person can still use this month */
  left: number
  businessLeft: number
}

/**
 * POST a question to /ai/chat and hand each server-sent event to its handler. A refusal before
 * the answer starts comes back as a normal API error.
 */
export async function streamChat(
  body: { conversationId?: string; message: string },
  on: { conversation?: (id: string) => void; tool?: (status: string) => void; token?: (t: string) => void; reset?: () => void },
  signal?: AbortSignal,
  retried = false
): Promise<ChatDone> {
  let res: Response
  try {
    res = await fetch("/api/v1/ai/chat", { method: "POST", credentials: "include", headers: { "content-type": "application/json", ...authHeader() }, body: JSON.stringify(body), signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError(0, "NETWORK", "Can't reach the server. Check your connection and try again.")
  }
  if (res.status === 401 && !retried && (await refreshAccessToken())) return streamChat(body, on, signal, true)
  if (!res.ok || !res.body) {
    const json = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null
    throw new ApiError(res.status, json?.error?.code ?? "INTERNAL", json?.error?.message ?? "AI could not answer just now.", json?.error?.details)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut: number
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      const event = /^event: (.+)$/m.exec(block)?.[1]
      const data = /^data: (.+)$/m.exec(block)?.[1]
      if (!event || !data) continue
      const p = JSON.parse(data)
      if (event === "conversation") on.conversation?.(p.id)
      else if (event === "tool") on.tool?.(p.status)
      else if (event === "token") on.token?.(p.t)
      else if (event === "reset") on.reset?.()
      else if (event === "done") return p as ChatDone
      else if (event === "error") throw new ApiError(503, "PROVIDER_UNAVAILABLE", p.message ?? "AI could not answer just now.")
    }
  }
  throw new ApiError(503, "PROVIDER_UNAVAILABLE", "The answer stopped before it finished.")
}

/** Starter questions, only for areas the person's role can see */
export const SUGGESTIONS: { q: string; permission: string }[] = [
  { q: "How much did we sell this month?", permission: "billing.invoice.view" },
  { q: "Kaun customers pe sabse zyada paisa baaki hai?", permission: "billing.invoice.view" },
  { q: "Which items are below reorder level?", permission: "inventory.stock.view" },
  { q: "How much do we owe suppliers?", permission: "inventory.supplier_bill.view" },
  { q: "Is mahine kharcha kis cheez pe sabse zyada hua?", permission: "finance.expense.view" },
  { q: "What are my overdue tasks?", permission: "tasks.task.view" },
  { q: "Any urgent support tickets open?", permission: "support.ticket.view" },
  { q: "Today's appointments", permission: "bookings.appointment.view" },
]

// ── Bill capture ──

export interface CaptureCheck {
  key: string
  level: "ok" | "warn" | "error"
  message: string
}

export interface CaptureDraftLine {
  itemId: string | null
  matchedItem: string | null
  description: string
  hsnSac: string | null
  unit: string | null
  quantity: number
  unitPricePaise: number
  discountPaise: number
  gstRateBp: number
}

export interface Capture {
  id: string
  fileId: string
  status: "read" | "failed" | "used"
  extracted: { supplierName: string | null; supplierGstin: string | null; billNumber: string | null; billDate: string | null; dueDate: string | null; total: number | null; unsure: string[] } | null
  checks: CaptureCheck[]
  draft: {
    contactId: string | null
    matchedSupplier: string | null
    newSupplier: { name: string | null; gstin: string | null } | null
    supplierRef: string | null
    supplierDate: string | null
    dueDate: string | null
    chargesPaise: number
    attachmentUrl: string
    lines: CaptureDraftLine[]
  } | null
  error: string | null
  billId: string | null
  createdAt: string
}

// ── Smart search ──

export interface SmartHit {
  type: string
  typeLabel: string
  id: string
  label: string
  sub: string | null
  link: string
  score: number
}

/** My morning summary (GET/PUT /ai/digest) */
export interface DigestFact {
  key: string
  line: string
  link: string
  level: "good" | "info" | "watch"
}
export interface DigestState {
  on: boolean
  hour: number
  email: string | null
  latest: { date: string; text: string; facts: DigestFact[]; byAi: boolean; emailedTo: string | null; credits: number } | null
}

/** Writing help (POST /ai/write) */
export type WritePurpose = "payment_reminder" | "payment_thanks" | "quote_followup" | "reply" | "improve"
export interface WriteRequest {
  purpose: WritePurpose
  recordId?: string
  text?: string
  tone?: "polite" | "friendly" | "firm"
  language?: "english" | "hinglish" | "hindi"
  channel?: "email" | "sms" | "chat"
}
export interface WriteResult {
  subject?: string
  message: string
  credits: number
}
