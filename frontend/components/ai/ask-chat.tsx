"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { AlertTriangle, ArrowUp, CalendarDays, Check, CheckCircle2, ClipboardList, Copy, IndianRupee, Link2, Loader2, Mic, Package, Receipt, Sparkles, Square, ThumbsDown, ThumbsUp, Truck, Wallet, X } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { SUGGESTIONS, credits, streamChat, type AskStatus, type ChatMessage } from "@/lib/ai"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useVoice } from "./use-voice"

// One Ask AHEAD chat: questions and streamed answers in a centred column, what it is checking,
// whether the numbers checked out, links to the records it used, copy, 👍 / 👎, Stop, and a
// composer that takes typing or the voice. Used in the side panel and on the Ask AHEAD page.

/** Light formatting for answers: **bold**, numbered and bulleted lines. Text only, never HTML. */
function Rich({ text }: { text: string }) {
  const lines = text.split("\n")
  const out: React.ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flush = () => {
    if (!list) return
    const Tag = list.ordered ? "ol" : "ul"
    out.push(<Tag key={out.length} className={cn("my-1 grid gap-0.5 pl-5", list.ordered ? "list-decimal" : "list-disc")}>{list.items.map((t, i) => <li key={i}>{bold(t)}</li>)}</Tag>)
    list = null
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    const dash = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (num || dash) {
      const ordered = !!num
      if (!list || list.ordered !== ordered) {
        flush()
        list = { ordered, items: [] }
      }
      list.items.push((num ?? dash)![1])
      continue
    }
    flush()
    if (line.trim()) out.push(<p key={out.length}>{bold(line)}</p>)
  }
  flush()
  return <div className="grid gap-1.5">{out}</div>
}
const bold = (t: string) => t.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part))

interface Live {
  question: string
  status: string[]
  text: string
}

export function AskChat({ conversationId, onConversation, status, compact, initial }: { conversationId: string | null; onConversation?: (id: string) => void; status: AskStatus | null; compact?: boolean; initial?: ChatMessage[] }) {
  const { can, me } = useAuth()
  const [messages, setMessages] = React.useState<ChatMessage[]>(initial ?? [])
  const [convId, setConvId] = React.useState<string | null>(conversationId)
  const [input, setInput] = React.useState("")
  const [live, setLive] = React.useState<Live | null>(null)
  const [error, setError] = React.useState<{ message: string; question: string; code?: string } | null>(null)
  // Credits this chat used since the status was read, so the count goes down as you ask
  const [spent, setSpent] = React.useState(0)
  const left = status ? Math.max(0, status.left - spent) : null
  const stop = React.useRef<AbortController | null>(null)
  const end = React.useRef<HTMLDivElement>(null)
  // Spoken words go into the box (after anything already typed); the person presses Send
  const typed = React.useRef("")
  const voice = useVoice(status?.voice ?? null, (t) => setInput(typed.current ? `${typed.current} ${t}` : t))
  const listening = voice.state === "listening"

  React.useEffect(() => {
    return () => stop.current?.abort()
  }, [])
  React.useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [messages, live?.text, live?.status.length, error])

  const ask = async (question: string) => {
    const q = question.trim()
    if (!q || live) return
    setInput("")
    setError(null)
    setLive({ question: q, status: [], text: "" })
    stop.current = new AbortController()
    try {
      const done = await streamChat(
        { message: q, ...(convId ? { conversationId: convId } : {}) },
        {
          conversation: (id) => {
            if (!convId) {
              setConvId(id)
              onConversation?.(id)
            }
          },
          tool: (s) => setLive((l) => (l && !l.status.includes(s) ? { ...l, status: [...l.status, s] } : l)),
          token: (t) => setLive((l) => (l ? { ...l, text: l.text + t } : l)),
          reset: () => setLive((l) => (l ? { ...l, text: "" } : l)),
        },
        stop.current.signal
      )
      const now = new Date().toISOString()
      setMessages((m) => [
        ...m,
        { id: `q-${done.messageId}`, role: "user", content: q, sources: [], verified: null, unverified: [], credits: 0, feedback: null, createdAt: now },
        { id: done.messageId, role: "assistant", content: done.answer, sources: done.sources, verified: done.verified, unverified: done.unverified, credits: done.credits, feedback: null, createdAt: now },
      ])
      setSpent((x) => x + done.credits)
    } catch (e) {
      if (stop.current?.signal.aborted) {
        setMessages((m) => [...m, { id: `q-${Date.now()}`, role: "user", content: q, sources: [], verified: null, unverified: [], credits: 0, feedback: null, createdAt: new Date().toISOString() }])
      } else {
        setError({ message: errorMessage(e), question: q, code: e instanceof ApiError ? e.code : undefined })
      }
    } finally {
      setLive(null)
    }
  }

  const rate = async (m: ChatMessage, rating: "up" | "down", note?: string) => {
    try {
      await api.post(`/ai/messages/${m.id}/feedback`, { rating, ...(note ? { note } : {}) })
      setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, feedback: rating } : x)))
      toast.success(rating === "up" ? "Thanks — marked helpful" : "Thanks — this helps us test the assistant")
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const empty = !messages.length && !live && !error
  const suggestions = SUGGESTIONS.filter((s) => can(s.permission)).slice(0, compact ? 4 : 6)
  const isOwner = can("ai.settings.view")
  const first = (me?.user.name ?? "").trim().split(/\s+/)[0]
  const col = compact ? "px-4" : "mx-auto w-full max-w-3xl px-4 sm:px-6"

  if (status && !status.available) {
    return (
      <div className="grid h-full place-content-center justify-items-center gap-2 px-6 py-12 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary"><Sparkles className="size-6" /></span>
        <p className="font-semibold">{!status.inPlan ? "Ask AHEAD is not part of your plan" : !status.enabled ? "AI is switched off for this business" : "Ask AHEAD is switched off"}</p>
        <p className="max-w-xs text-sm text-muted-foreground">{isOwner ? "You can change this in Settings › AI." : "Ask your owner to switch it on in Settings › AI."}</p>
        {isOwner && <Link href={status.inPlan ? "/app/settings/ai" : "/app/billing"} className={buttonVariants({ size: "sm" })}>{status.inPlan ? "Open Settings › AI" : "See plans"}</Link>}
      </div>
    )
  }

  const submit = () => {
    if (listening) voice.toggle()
    void ask(input)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn(col, "grid gap-6 py-6")}>
          {empty && (
            <div className={cn("grid justify-items-center gap-5 text-center", compact ? "pt-4" : "pt-[8vh]")}>
              <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-primary to-primary/60 text-primary-foreground shadow-lg shadow-primary/20"><Sparkles className="size-6" /></span>
              <div className="grid gap-1">
                <p className={cn("font-semibold tracking-tight", compact ? "text-lg" : "text-2xl")}>{first ? `Hi ${first}, what would you like to know?` : "What would you like to know?"}</p>
                <p className="mx-auto max-w-md text-sm text-muted-foreground">Ask in English, Hindi or Hinglish. Answers come only from your own records, and only what your role can see.</p>
              </div>
              <div className={cn("grid w-full gap-2 text-left", !compact && "sm:grid-cols-2")}>
                {suggestions.map((s) => {
                  const Icon = SUGGESTION_ICON[s.permission.split(".").slice(0, 2).join(".")] ?? Sparkles
                  return (
                    <button key={s.q} type="button" onClick={() => void ask(s.q)} className="group flex items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-sm transition-colors hover:border-primary/50 hover:bg-primary/5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-primary/10 group-hover:text-primary"><Icon className="size-4" /></span>
                      <span className="min-w-0">{s.q}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {messages.map((m) => (m.role === "user" ? <Question key={m.id} text={m.content} /> : <Answer key={m.id} m={m} onRate={rate} />))}

          {live && (
            <>
              <Question text={live.question} />
              <div className="flex gap-3" aria-live="polite">
                <Avatar />
                <div className="min-w-0 flex-1 pt-1 text-sm leading-relaxed">
                  {live.text ? (
                    <Rich text={live.text} />
                  ) : (
                    <div className="grid gap-2 text-muted-foreground">
                      <span className="typing-dots text-primary" aria-label="Thinking"><i /><i /><i /></span>
                      {live.status.length > 0 && (
                        <ul className="grid gap-1 text-xs">
                          {live.status.map((s, i) => (
                            <li key={s} className="flex items-center gap-1.5">{i < live.status.length - 1 ? <Check className="size-3.5 text-success" /> : <Loader2 className="size-3.5 animate-spin" />} {s}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="flex gap-3">
              <Avatar />
              <div className="grid flex-1 gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm">
                <p className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" /> {error.message}</p>
                <div className="flex flex-wrap gap-2">
                  {error.code === "LIMIT_REACHED" ? (
                    isOwner ? <Link href="/app/settings/ai" className={buttonVariants({ size: "sm", variant: "outline" })}>See AI credits</Link> : null
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => void ask(error.question)}>Try again</Button>
                  )}
                </div>
              </div>
            </div>
          )}
          <div ref={end} />
        </div>
      </div>

      <form
        className={cn(col, "shrink-0 pb-3")}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className={cn("rounded-2xl border bg-card shadow-sm transition-shadow focus-within:border-primary/40 focus-within:ring-3 focus-within:ring-primary/10", listening && "border-destructive/40 ring-3 ring-destructive/10")}>
          <textarea
            aria-label="Your question"
            rows={1}
            value={input}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={listening ? "Listening… speak now" : voice.state === "working" ? "Writing out what you said…" : "Ask about sales, dues, stock, expenses…"}
            className="block max-h-40 min-h-12 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground"
            disabled={!!live}
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            {listening ? (
              <div className="flex min-w-0 flex-1 items-center gap-2.5 pl-1 text-destructive">
                <span className="relative flex size-2.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60" /><span className="relative inline-flex size-2.5 rounded-full bg-destructive" /></span>
                <span className="voice-bars" aria-hidden>{Array.from({ length: 14 }, (_, i) => <i key={i} />)}</span>
                <span className="text-xs font-medium tabular-nums">0:{String(voice.seconds).padStart(2, "0")}</span>
                <span className="hidden truncate text-xs text-muted-foreground sm:inline">Speak now · up to 60 seconds</span>
                <span className="ml-auto flex gap-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => { voice.cancel(); setInput(typed.current) }}><X /> Cancel</Button>
                  <Button type="button" variant="destructive" size="sm" onClick={() => void voice.toggle()}><Square className="fill-current" /> Done</Button>
                </span>
              </div>
            ) : (
              <>
                {status?.voice && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="rounded-full text-muted-foreground"
                    aria-label={!voice.supported ? "Voice needs Chrome, Edge or Safari" : "Speak your question"}
                    disabled={!!live || voice.state === "working" || !voice.supported}
                    onClick={() => {
                      typed.current = input.trim()
                      void voice.toggle()
                    }}
                  >
                    {voice.state === "working" ? <Loader2 className="animate-spin" /> : <Mic />}
                  </Button>
                )}
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {voice.state === "working" ? "Writing out what you said…" : left === null ? "" : `${status?.typical?.question ? `About ${credits(status.typical.question)} a question · ` : ""}${formatNumber(left)} left`}
                </span>
                {live ? (
                  <Button type="button" size="icon-sm" variant="outline" className="rounded-full" aria-label="Stop answering" onClick={() => stop.current?.abort()}><Square className="size-3.5 fill-current" /></Button>
                ) : (
                  <Button type="submit" size="icon-sm" className="rounded-full" aria-label="Send (Enter)" disabled={!input.trim()}><ArrowUp /></Button>
                )}
              </>
            )}
          </div>
        </div>
        {voice.error ? (
          <p role="alert" className="mt-1.5 flex items-start gap-1.5 px-1 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> <span className="flex-1">{voice.error}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Close message" onClick={voice.clearError}><X /></Button>
          </p>
        ) : (
          <p className="mt-1.5 text-center text-xs text-muted-foreground">AI can make mistakes. Check important numbers before you use them.</p>
        )}
      </form>
    </div>
  )
}

const SUGGESTION_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  "billing.invoice": IndianRupee,
  "inventory.stock": Package,
  "inventory.supplier_bill": Truck,
  "finance.expense": Wallet,
  "tasks.task": ClipboardList,
  "support.ticket": Receipt,
  "bookings.appointment": CalendarDays,
}

function Avatar() {
  return <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-primary-foreground" aria-hidden><Sparkles className="size-3.5" /></span>
}

function Question({ text }: { text: string }) {
  return <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-sm whitespace-pre-wrap">{text}</div>
}

function Answer({ m, onRate }: { m: ChatMessage; onRate: (m: ChatMessage, r: "up" | "down", note?: string) => Promise<void> }) {
  const [why, setWhy] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)
  const copy = () =>
    void navigator.clipboard.writeText(m.content.replace(/\*\*/g, "")).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  return (
    <div className="group/answer flex gap-3">
      <Avatar />
      <div className="grid min-w-0 flex-1 gap-2.5 pt-1 text-sm leading-relaxed">
        <Rich text={m.content} />
        {(m.sources.length > 0 || m.verified !== null) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {m.verified === true && <span className="inline-flex h-6 items-center gap-1 rounded-full bg-success-solid/10 px-2 text-xs font-medium text-success " title="Every number in this answer was found in your records"><CheckCircle2 className="size-3.5" /> Numbers checked</span>}
            {m.verified === false && (
              <span title={`Not found in your data: ${m.unverified.join(", ")}`} className="inline-flex h-6 items-center gap-1 rounded-full bg-warning-solid/10 px-2 text-xs font-medium text-warning ">
                <AlertTriangle className="size-3.5" /> Check: {m.unverified.slice(0, 3).join(", ")}
              </span>
            )}
            {m.sources.slice(0, 5).map((s) => (
              <Link key={s.link} href={s.link.replace(/^https?:\/\/[^/]+/, "")} className="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary">
                <Link2 className="size-3" /> {s.label}
              </Link>
            ))}
          </div>
        )}
        <div className="-ml-1.5 flex items-center gap-0.5 text-muted-foreground">
          <Button type="button" variant="ghost" size="icon-xs" aria-label={copied ? "Copied" : "Copy answer"} onClick={copy}>{copied ? <Check /> : <Copy />}</Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={m.feedback === "up" ? "You marked this helpful" : "Helpful"} aria-pressed={m.feedback === "up"} className={cn(m.feedback === "up" && "text-primary")} onClick={() => void onRate(m, "up")} disabled={!!m.feedback}><ThumbsUp /></Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={m.feedback === "down" ? "You marked this not helpful" : "Not helpful"} aria-pressed={m.feedback === "down"} className={cn(m.feedback === "down" && "text-destructive")} onClick={() => setWhy("")} disabled={!!m.feedback}><ThumbsDown /></Button>
          {m.credits > 0 && <span className="ml-1.5 text-xs">{m.credits} credit{m.credits === 1 ? "" : "s"}</span>}
        </div>
        {why !== null && !m.feedback && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void onRate(m, "down", why.trim() || undefined).then(() => setWhy(null))
            }}
          >
            <input aria-label="What was wrong" autoFocus value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} placeholder="What was wrong? (optional)" className="h-9 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm" />
            <Button type="submit" size="sm" variant="outline">Send</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setWhy(null)}>Cancel</Button>
          </form>
        )}
      </div>
    </div>
  )
}
