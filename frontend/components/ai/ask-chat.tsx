"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { AlertTriangle, CheckCircle2, Loader2, Mic, SendHorizontal, Sparkles, Square, ThumbsDown, ThumbsUp } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { SUGGESTIONS, streamChat, type AskStatus, type ChatMessage } from "@/lib/ai"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

// One Ask AHEAD chat (wireframes 1, 2 and 4): questions and streamed answers, what it is checking,
// whether the numbers checked out, links to the records it used, credits, 👍 / 👎, and Stop.
// Used in the side panel and on the full history page.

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
  const { can } = useAuth()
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
  const suggestions = SUGGESTIONS.filter((s) => can(s.permission)).slice(0, 5)
  const isOwner = can("ai.settings.view")

  if (status && !status.available) {
    return (
      <div className="grid justify-items-center gap-2 px-6 py-12 text-center">
        <Sparkles className="size-6 text-primary" />
        <p className="font-semibold">{!status.inPlan ? "Ask AHEAD is not part of your plan" : !status.enabled ? "AI is switched off for this business" : "Ask AHEAD is switched off"}</p>
        <p className="max-w-xs text-sm text-muted-foreground">{isOwner ? "The owner can change this in Settings › AI." : "Ask your owner to switch it on in Settings › AI."}</p>
        {isOwner && <Link href={status.inPlan ? "/app/settings/ai" : "/app/billing"} className={buttonVariants({ size: "sm" })}>{status.inPlan ? "Open Settings › AI" : "See plans"}</Link>}
      </div>
    )
  }

  return (
    <div className={cn("flex min-h-full flex-col", compact ? "" : "rounded-xl")}>
      <div className="flex-1 space-y-3 px-4 py-4">
        {empty && (
          <div className="grid justify-items-center gap-2 px-2 py-8 text-center">
            <Sparkles className="size-6 text-primary" />
            <p className="font-semibold">Ask about your business</p>
            <p className="max-w-xs text-xs text-muted-foreground">In English, Hindi or Hinglish. Answers come only from your records, and only what your role can see. It can read, not change anything.</p>
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {suggestions.map((s) => (
                <button key={s.q} type="button" onClick={() => void ask(s.q)} className="rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground">
                  {s.q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (m.role === "user" ? <Question key={m.id} text={m.content} /> : <Answer key={m.id} m={m} onRate={rate} />))}
        {live && (
          <>
            <Question text={live.question} />
            <div className="grid gap-2 rounded-xl rounded-bl-sm border px-3 py-2.5 text-[13px]" aria-live="polite">
              {live.status.length > 0 && !live.text && (
                <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> {live.status.join(" · ")}</p>
              )}
              {live.text ? <Rich text={live.text} /> : !live.status.length && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Thinking…</p>}
            </div>
          </>
        )}
        {error && (
          <div className="grid gap-2 rounded-xl border border-destructive/40 px-3 py-2.5 text-[13px]">
            <p className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" /> {error.message}</p>
            <div className="flex flex-wrap gap-2">
              {error.code === "LIMIT_REACHED" ? (
                isOwner ? <Link href="/app/settings/ai" className={buttonVariants({ size: "sm", variant: "outline" })}>See AI credits</Link> : null
              ) : (
                <Button size="sm" variant="outline" onClick={() => void ask(error.question)}>Try again</Button>
              )}
            </div>
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        className="sticky bottom-0 grid gap-1.5 border-t bg-card px-4 pt-3 pb-3"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(input)
        }}
      >
        <div className="flex items-end gap-2">
          <Textarea
            aria-label="Your question"
            rows={1}
            value={input}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                void ask(input)
              }
            }}
            placeholder="Ask about sales, dues, stock, expenses…"
            className="max-h-32 min-h-10 resize-none"
            disabled={!!live}
          />
          <Button type="button" variant="ghost" size="icon" aria-label="Voice (coming soon)" title="Voice comes soon" disabled><Mic /></Button>
          {live ? (
            <Button type="button" size="icon" variant="outline" aria-label="Stop" onClick={() => stop.current?.abort()}><Square /></Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim()}><SendHorizontal /></Button>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>{left === null ? "" : `About 1 credit a question · ${formatNumber(left)} left for you`}</span>
          <span>Made with AI — check before using</span>
        </div>
      </form>
    </div>
  )
}

function Question({ text }: { text: string }) {
  return <div className="ml-auto max-w-[85%] rounded-xl rounded-br-sm bg-primary px-3 py-2 text-[13px] whitespace-pre-wrap text-primary-foreground">{text}</div>
}

function Answer({ m, onRate }: { m: ChatMessage; onRate: (m: ChatMessage, r: "up" | "down", note?: string) => Promise<void> }) {
  const [why, setWhy] = React.useState<string | null>(null)
  return (
    <div className="grid gap-2 rounded-xl rounded-bl-sm border px-3 py-2.5 text-[13px]">
      <Rich text={m.content} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
        {m.verified === true && <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/50 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="size-3" /> Checked</span>}
        {m.verified === false && (
          <span title={`Not found in your data: ${m.unverified.join(", ")}`} className="inline-flex items-center gap-1 rounded-full border border-amber-500/60 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-400">
            <AlertTriangle className="size-3" /> Not verified{m.unverified.length ? `: ${m.unverified.slice(0, 3).join(", ")}` : ""}
          </span>
        )}
        {m.sources.slice(0, 4).map((s) => (
          <a key={s.link} href={s.link.replace(/^https?:\/\/[^/]+/, "")} className="text-primary underline underline-offset-2">{s.label}</a>
        ))}
        {m.credits > 0 && <span>· {m.credits} credit{m.credits === 1 ? "" : "s"}</span>}
        <span className="ml-auto flex items-center gap-0.5">
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Helpful" aria-pressed={m.feedback === "up"} className={cn(m.feedback === "up" && "text-primary")} onClick={() => void onRate(m, "up")} disabled={!!m.feedback}><ThumbsUp /></Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Not helpful" aria-pressed={m.feedback === "down"} className={cn(m.feedback === "down" && "text-destructive")} onClick={() => setWhy("")} disabled={!!m.feedback}><ThumbsDown /></Button>
        </span>
      </div>
      {why !== null && !m.feedback && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void onRate(m, "down", why.trim() || undefined).then(() => setWhy(null))
          }}
        >
          <input aria-label="What was wrong" autoFocus value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} placeholder="What was wrong? (optional)" className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-2.5 text-xs" />
          <Button type="submit" size="sm" variant="outline">Send</Button>
        </form>
      )}
    </div>
  )
}
