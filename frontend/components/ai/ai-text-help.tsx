"use client"

import * as React from "react"
import { toast } from "sonner"
import { Loader2, Sparkles, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { WriteResult } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { useWritingOn } from "./write-with-ai"

// Writing help inside a message box (wireframe 4): "Write reply" drafts an answer to the
// customer's last message, "Make it better" polishes what was typed. The draft goes into the box,
// never sent; Undo puts back what was there.

type Lang = "english" | "hinglish" | "hindi"

export function AiTextHelp({ value, onChange, replyTo, channel = "chat", disabled }: {
  value: string
  onChange: (text: string) => void
  /** The customer's message to answer; without it only "Make it better" shows */
  replyTo?: string | null
  channel?: "chat" | "email"
  disabled?: boolean
}) {
  const on = useWritingOn()
  const [busy, setBusy] = React.useState<"reply" | "improve" | null>(null)
  const [language, setLanguage] = React.useState<Lang>("english")
  const [before, setBefore] = React.useState<string | null>(null)
  if (!on) return null

  const run = async (purpose: "reply" | "improve") => {
    setBusy(purpose)
    try {
      const out = await api.post<WriteResult>("/ai/write", { purpose, text: purpose === "reply" ? replyTo : value, language, channel })
      setBefore(value)
      onChange(out.message)
      toast.success(purpose === "reply" ? "Draft reply added. Check it before sending." : "Rewritten. Check it before sending.")
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {replyTo && (
        <Button type="button" variant="outline" size="sm" className="border-primary/40 text-primary hover:text-primary" disabled={disabled || !!busy} onClick={() => void run("reply")}>
          {busy === "reply" ? <Loader2 className="animate-spin" /> : <Sparkles />} Write reply
        </Button>
      )}
      <Button type="button" variant="outline" size="sm" className="border-primary/40 text-primary hover:text-primary" disabled={disabled || !!busy || value.trim().length < 5} title={value.trim().length < 5 ? "Write something first" : undefined} onClick={() => void run("improve")}>
        {busy === "improve" ? <Loader2 className="animate-spin" /> : <Sparkles />} Make it better
      </Button>
      <select aria-label="AI language" value={language} onChange={(e) => setLanguage(e.target.value as Lang)} className="h-8 rounded-md border bg-transparent px-2 text-xs text-muted-foreground" disabled={!!busy}>
        <option value="english">English</option>
        <option value="hinglish">Hinglish</option>
        <option value="hindi">Hindi</option>
      </select>
      {before !== null && !busy && (
        <Button type="button" variant="ghost" size="sm" onClick={() => { onChange(before); setBefore(null) }}>
          <Undo2 /> Undo
        </Button>
      )}
      <span className="text-[11px] text-muted-foreground">{channel === "email" ? "Words like {Customer name} are kept" : "About 1 credit"}</span>
    </div>
  )
}
