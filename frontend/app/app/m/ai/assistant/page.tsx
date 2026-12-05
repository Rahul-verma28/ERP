"use client"

import * as React from "react"
import { toast } from "sonner"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { AskChat } from "@/components/ai/ask-chat"
import { ModuleLocked, NoAccess } from "@/components/page-states"
import type { AskStatus, ChatMessage } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"

// AI › Ask AHEAD (wireframe 3): your own chats on the left, newest first, grouped by day; the
// chat on the right. Chats are kept for the days set in Settings › AI, then deleted.

interface Conv {
  id: string
  title: string
  updatedAt: string
}

const group = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return days < 1 ? "Today" : days < 7 ? "Last 7 days" : days < 30 ? "Last 30 days" : "Older"
}

export default function AskAheadPage() {
  const { can, me } = useAuth()
  const allowed = can("ai.assistant.view")
  const list = useApi<{ data: Conv[] }>(allowed ? "/ai/conversations" : null)
  const status = useApi<AskStatus>(allowed ? "/ai/status" : null)
  const [selected, setSelected] = React.useState<string | null>(null)
  const [loaded, setLoaded] = React.useState<{ id: string | null; messages: ChatMessage[]; key: number }>({ id: null, messages: [], key: 0 })

  const open = async (id: string | null) => {
    setSelected(id)
    if (!id) return setLoaded((l) => ({ id: null, messages: [], key: l.key + 1 }))
    try {
      const c = await api.get<{ messages: ChatMessage[] }>(`/ai/conversations/${id}`)
      setLoaded((l) => ({ id, messages: c.messages, key: l.key + 1 }))
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }
  const remove = async (id: string) => {
    try {
      await api.delete(`/ai/conversations/${id}`)
      toast.success("Chat deleted")
      if (selected === id) void open(null)
      void list.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  if (me?.modules?.ai?.status === "inactive") return <ModuleLocked name="AI" description="Ask about your business in plain language" canUpgrade={can("tenant.billing.view")} />
  if (!allowed) return <NoAccess what="Ask AHEAD" />
  const rows = list.data?.data ?? []
  const groups = ["Today", "Last 7 days", "Last 30 days", "Older"].map((g) => ({ g, items: rows.filter((r) => group(r.updatedAt) === g) })).filter((x) => x.items.length)

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight">Ask AHEAD</h1>
        <p className="text-[13px] text-muted-foreground">Your chats with the assistant. Only you see them. Tip: press Ctrl+J on any page to ask from a side panel.</p>
      </div>
      <div className="ui-surface grid min-h-[560px] overflow-hidden md:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="grid min-w-0 content-start gap-1 border-b p-3 md:border-r md:border-b-0">
          <Button size="sm" className="mb-2 justify-self-start" onClick={() => void open(null)}><Plus /> New chat</Button>
          {!list.data && <><Skeleton className="h-8" /><Skeleton className="h-8" /></>}
          {list.data && !rows.length && <p className="px-2 py-4 text-xs text-muted-foreground">No chats yet.</p>}
          {groups.map(({ g, items }) => (
            <div key={g} className="grid min-w-0 gap-0.5">
              <p className="px-2 pt-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g}</p>
              {items.map((c) => (
                <div key={c.id} className={cn("group flex min-w-0 items-center gap-1 rounded-lg", selected === c.id && "bg-primary/10")}>
                  <button type="button" onClick={() => void open(c.id)} className={cn("min-w-0 flex-1 truncate px-2 py-1.5 text-left text-[13px]", selected === c.id && "font-semibold")}>{c.title}</button>
                  <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete chat ${c.title}`} className="opacity-60 group-hover:opacity-100" onClick={() => void remove(c.id)}><Trash2 /></Button>
                </div>
              ))}
            </div>
          ))}
        </aside>
        <div className="min-w-0">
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
      </div>
    </div>
  )
}
