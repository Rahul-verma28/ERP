"use client"

import * as React from "react"
import Link from "next/link"
import { History, Plus, Sparkles } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { SidePanel } from "@/components/side-panel"
import { AskChat } from "@/components/ai/ask-chat"
import type { AskStatus } from "@/lib/ai"
import { useAuth } from "@/lib/auth"
import { useApi } from "@/lib/use-api"

// The ✦ Ask AHEAD button in the top bar (and Ctrl+J): opens the assistant in a side panel on any
// page. Hidden when the plan, the owner's switch or the person's role doesn't allow it.

export function AskButton() {
  const { can, me } = useAuth()
  const allowed = can("ai.assistant.create") && me?.modules?.ai?.status === "active"
  const status = useApi<AskStatus>(allowed ? "/ai/status" : null)
  const [open, setOpen] = React.useState(false)
  const [chat, setChat] = React.useState(0)
  const show = allowed && !!status.data?.available

  React.useEffect(() => {
    if (!show) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [show])

  // Fresh credits each time it opens
  React.useEffect(() => {
    if (open) void status.reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload is stable for the path
  }, [open])

  if (!show) return null
  return (
    <>
      <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setOpen(true)} aria-label="Ask AHEAD (Ctrl+J)" title="Ask AHEAD (Ctrl+J)">
        <Sparkles className="size-4 text-primary" /> <span className="hidden sm:inline">Ask AHEAD</span>
      </Button>
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        eyebrow="AI assistant"
        title="Ask AHEAD"
        wide
        action={
          <>
            <Link href="/app/m/ai/assistant" onClick={() => setOpen(false)} className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="All chats" title="All chats"><History className="size-4" /></Link>
            <Button variant="ghost" size="icon" aria-label="New chat" title="New chat" onClick={() => setChat((c) => c + 1)}><Plus className="size-4" /></Button>
          </>
        }
      >
        <AskChat key={chat} conversationId={null} status={status.data ?? null} compact />
      </SidePanel>
    </>
  )
}
