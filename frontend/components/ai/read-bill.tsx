"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { FileUp, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { credits, type AskStatus, type Capture } from "@/lib/ai"
import { api, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { uploadFile } from "@/lib/files"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"

// "Read a bill with AI" on Supplier bills (wireframe 1): one photo or PDF of a supplier's GST bill,
// read by AI, then checked by the person on the review page before it fills the bill form.

const MAX_BYTES = 8 * 1024 * 1024
const OK_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"]

export function ReadBillButton() {
  const { can, me } = useAuth()
  const allowed = can("inventory.supplier_bill.create") && can("ai.assistant.view") && me?.modules?.ai?.status === "active"
  const status = useApi<AskStatus>(allowed ? "/ai/status" : null)
  const [open, setOpen] = React.useState(false)
  if (!allowed || !status.data?.capture) return null
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Sparkles className="text-primary" /> Read a bill with AI
      </Button>
      {open && <ReadBillDialog each={status.data.typical?.bill ?? null} onClose={() => setOpen(false)} />}
    </>
  )
}

function ReadBillDialog({ each, onClose }: { each: number | null; onClose: () => void }) {
  const router = useRouter()
  const [file, setFile] = React.useState<File | null>(null)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [stage, setStage] = React.useState<"pick" | "upload" | "read">("pick")
  const [over, setOver] = React.useState(false)
  const input = React.useRef<HTMLInputElement>(null)

  const choose = (f: File | undefined) => {
    if (!f) return
    if (!OK_TYPES.includes(f.type)) return setProblem("Use a photo (JPG, PNG, WebP) or a PDF of the bill.")
    if (f.size > MAX_BYTES) return setProblem("Use a file up to 8 MB.")
    setProblem(null)
    setFile(f)
  }

  const read = async () => {
    if (!file) return
    try {
      setStage("upload")
      const up = await uploadFile(file, { kind: "document" })
      setStage("read")
      const cap = await api.post<Capture>("/ai/capture", { fileId: up.id })
      if (cap.status === "failed") {
        setStage("pick")
        return setProblem(cap.error ?? "The bill could not be read. Try a sharper, straight photo.")
      }
      router.push(`/app/m/purchase/capture/${cap.id}`)
    } catch (e) {
      setStage("pick")
      toast.error(errorMessage(e))
    }
  }

  const busy = stage !== "pick"
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Read a supplier bill</DialogTitle>
          <DialogDescription>AI reads the bill; you check every field before anything is saved.{each ? ` About ${credits(each)} a bill.` : ""}</DialogDescription>
        </DialogHeader>
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            choose(e.dataTransfer.files[0])
          }}
          className={cn("grid justify-items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors", over ? "border-primary bg-primary/5" : "hover:bg-muted/50")}
        >
          {busy ? <Loader2 className="size-6 animate-spin text-primary" /> : <FileUp className="size-6 text-primary" />}
          <span className="text-sm font-semibold">{stage === "upload" ? "Uploading…" : stage === "read" ? "Reading the bill… (about 5 seconds)" : file ? file.name : "Drop the bill here, or choose a file"}</span>
          <span className="text-xs text-muted-foreground">Photo (JPG, PNG, WebP) or PDF · up to 8 MB · on a phone you can take a photo</span>
        </button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = "" }} />
        {problem && <p className="text-sm text-destructive">{problem}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void read()} disabled={!file || busy}>{busy && <Loader2 className="animate-spin" />} Read the bill</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
