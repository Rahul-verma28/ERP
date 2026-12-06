"use client"

import * as React from "react"
import { toast } from "sonner"
import { History, MessageSquare, Plus, Search, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { AskChat } from "@/components/ai/ask-chat"
import { MorningSummaryButton } from "@/components/ai/morning-summary"
import { ConfirmDialog } from "@/components/common"
import { ModuleLocked, NoAccess } from "@/components/page-states"
import { SidePanel } from "@/components/side-panel"
import type { AskStatus, ChatMessage } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"

// AI › Ask AHEAD: a chat app. Your own chats on the left (newest first, by day, searchable), the
// chat on the right, and your morning summary setting under the list. Chats are kept for the
// days set in Settings › AI, then deleted. Only you see your chats.

interface Conv {
  id: string
  title: string
  updatedAt: string
}

const group = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return days < 1 ? "Today" : days < 2 ? "Yesterday" : days < 7 ? "Last 7 days" : days < 30 ? "Last 30 days" : "Older"
}
const GROUPS = ["Today", "Yesterday", "Last 7 days", "Last 30 days", "Older"]

export default function AskAheadPage() {
  const { can, me } = useAuth()
  const allowed = can("ai.assistant.view")
  const list = useApi<{ data: Conv[] }>(allowed ? "/ai/conversations" : null)
  const status = useApi<AskStatus>(allowed ? "/ai/status" : null)
  const [selected, setSelected] = React.useState<string | null>(null)
  const [loaded, setLoaded] = React.useState<{ id: string | null; messages: ChatMessage[]; key: number }>({ id: null, messages: [], key: 0 })
  const [deleting, setDeleting] = React.useState<Conv | null>(null)
  const [history, setHistory] = React.useState(false)

  const open = async (id: string | null) => {
    setSelected(id)
    setHistory(false)
    if (!id) return setLoaded((l) => ({ id: null, messages: [], key: l.key + 1 }))
    try {
      const c = await api.get<{ messages: ChatMessage[] }>(`/ai/conversations/${id}`)
      setLoaded((l) => ({ id, messages: c.messages, key: l.key + 1 }))
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }
  const remove = async (c: Conv) => {
    try {
      await api.delete(`/ai/conversations/${c.id}`)
      toast.success("Chat deleted")
      if (selected === c.id) void open(null)
      void list.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  if (me?.modules?.ai?.status === "inactive") return <ModuleLocked name="AI" description="Ask about your business in plain language" canUpgrade={can("tenant.billing.view")} />
  if (!allowed) return <NoAccess what="Ask AHEAD" />

  const chats = (
    <ChatList
      rows={list.data?.data ?? null}
      selected={selected}
      onOpen={(id) => void open(id)}
      onNew={() => void open(null)}
      onDelete={setDeleting}
      footer={status.data?.available && status.data.summary ? <MorningSummaryButton /> : null}
    />
  )

  return (
    <div className="ui-surface grid h-[calc(100dvh-7rem)] min-h-[560px] overflow-hidden md:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="hidden min-h-0 border-r bg-muted/30 md:flex md:flex-col">{chats}</aside>

      <section className="flex min-h-0 flex-col">
        <header className="flex items-center gap-2 border-b px-4 py-2.5">
          <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Your chats" onClick={() => setHistory(true)}><History /></Button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{(selected && list.data?.data.find((c) => c.id === selected)?.title) || "New chat"}</h1>
            <p className="truncate text-xs text-muted-foreground">Ask AHEAD · answers from your own records · press Ctrl+J on any page</p>
          </div>
          <Button variant="outline" size="sm" className="md:hidden" onClick={() => void open(null)}><Plus /> New chat</Button>
        </header>
        <div className="min-h-0 flex-1">
          <AskChat
            key={loaded.key}
            conversationId={loaded.id}
            initial={loaded.messages}
            status={status.data ?? null}
            onConversation={(id) => {
              setSelected(id)
              void list.reload()
            }}
          />
        </div>
      </section>

      <SidePanel open={history} onOpenChange={setHistory} eyebrow="Ask AHEAD" title="Your chats">
        <div className="flex h-full flex-col">{chats}</div>
      </SidePanel>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this chat?"
        description={deleting ? `“${deleting.title}” will be deleted for good.` : ""}
        confirmLabel="Delete chat"
        destructive
        onConfirm={async () => {
          if (deleting) await remove(deleting)
          setDeleting(null)
        }}
      />
    </div>
  )
}

function ChatList({ rows, selected, onOpen, onNew, onDelete, footer }: { rows: Conv[] | null; selected: string | null; onOpen: (id: string) => void; onNew: () => void; onDelete: (c: Conv) => void; footer: React.ReactNode }) {
  const [q, setQ] = React.useState("")
  const shown = (rows ?? []).filter((r) => !q.trim() || r.title.toLowerCase().includes(q.trim().toLowerCase()))
  const groups = GROUPS.map((g) => ({ g, items: shown.filter((r) => group(r.updatedAt) === g) })).filter((x) => x.items.length)
  return (
    <>
      <div className="grid gap-2 p-3">
        <Button onClick={onNew} className="w-full"><Plus /> New chat</Button>
        <label className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your chats" aria-label="Search your chats" className="h-9 w-full rounded-xl border bg-card pr-3 pl-9 text-sm outline-none focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/10" />
        </label>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Your chats">
        {!rows && <div className="grid gap-1.5 px-1"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div>}
        {rows && !shown.length && (
          <p className="flex flex-col items-center gap-1.5 px-3 py-8 text-center text-xs text-muted-foreground">
            <MessageSquare className="size-5" /> {q ? "No chat matches that." : "No chats yet. Ask your first question."}
          </p>
        )}
        {groups.map(({ g, items }) => (
          <div key={g} className="grid gap-0.5 pb-2">
            <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold text-muted-foreground">{g}</p>
            {items.map((c) => (
              <div key={c.id} className={cn("group flex min-w-0 items-center rounded-lg transition-colors hover:bg-muted", selected === c.id && "bg-primary/10 hover:bg-primary/10")}>
                <button type="button" onClick={() => onOpen(c.id)} aria-current={selected === c.id ? "page" : undefined} className={cn("min-w-0 flex-1 truncate px-2.5 py-2 text-left text-[13px]", selected === c.id ? "font-semibold text-primary" : "text-foreground/90")}>
                  {c.title}
                </button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label="Delete chat" className="mr-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onDelete(c)}><Trash2 /></Button>
              </div>
            ))}
          </div>
        ))}
      </nav>
      {footer && <div className="border-t p-3">{footer}</div>}
    </>
  )
}
