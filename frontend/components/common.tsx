"use client"

import * as React from "react"
import { Loader2, Search, type LucideIcon } from "lucide-react"
import { Pill } from "@/components/page-parts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { paiseToRupees, rupeesToPaise } from "@/lib/money"

export function SearchInput({ value, onChange, placeholder = "Search…", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-9" aria-label={placeholder} />
    </div>
  )
}

export function EmptyState({ icon: Icon, title, description, action }: { icon: LucideIcon; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
      <span className="grid size-11 place-items-center rounded-2xl bg-muted">
        <Icon className="size-5 text-muted-foreground" />
      </span>
      <p className="mt-1 font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}


export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-4 animate-spin text-muted-foreground", className)} aria-label="Loading" />
}

/** Rupee amount input that reports integer paise to the parent. */
export function MoneyInput({
  value,
  onChange,
  id,
  className,
  ...props
}: { value: number | null; onChange: (paise: number | null) => void } & Omit<React.ComponentProps<typeof Input>, "value" | "onChange">) {
  const [text, setText] = React.useState(paiseToRupees(value))
  const [focused, setFocused] = React.useState(false)
  const shown = focused ? text : paiseToRupees(value)
  return (
    <div className={cn("relative", className)}>
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
      <Input
        id={id}
        inputMode="decimal"
        value={shown}
        placeholder="0.00"
        className="pl-7 text-right tabular-nums"
        onFocus={() => {
          setText(paiseToRupees(value))
          setFocused(true)
        }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value)
          onChange(rupeesToPaise(e.target.value))
        }}
        {...props}
      />
    </div>
  )
}

// Status words to the shared pill tones (components/page-parts.tsx Pill). One colour meaning everywhere.
const STATUS_TONE: Record<string, string> = {
  draft: "slate", sent: "blue", accepted: "emerald", declined: "rose", converted: "violet", issued: "amber",
  partially_paid: "amber", paid: "emerald", cancelled: "rose", overdue: "rose", todo: "slate", in_progress: "blue",
  done: "emerald", scheduled: "slate", confirmed: "blue", completed: "emerald", no_show: "rose", new: "blue",
  contacted: "amber", qualified: "emerald", lost: "slate", low: "slate", medium: "blue", high: "amber", urgent: "rose",
  open: "blue", part_received: "amber", received: "emerald", billed: "violet", closed: "slate", approved: "blue",
  unpaid: "amber", part_paid: "amber",
}

const STATUS_LABEL: Record<string, string> = { partially_paid: "Partly paid", in_progress: "In progress", no_show: "No-show", todo: "To do", part_received: "Part received", part_paid: "Part paid" }

/** "part_received" → "Part received", "open" → "Open" */
export const statusWord = (status: string) => STATUS_LABEL[status] ?? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ")

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <Pill color={STATUS_TONE[status] ?? "slate"} strike={status === "cancelled"} className="capitalize">
      {label ?? statusWord(status)}
    </Pill>
  )
}

/** Confirmation dialog with optional reason field. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  reasonLabel,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  description?: string
  confirmLabel?: string
  destructive?: boolean
  reasonLabel?: string
  onConfirm: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {reasonLabel && <Input aria-label={reasonLabel} placeholder={reasonLabel} value={reason} onChange={(e) => setReason(e.target.value)} />}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Back
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={busy || (!!reasonLabel && reason.trim().length < 3)}
            onClick={async () => {
              setBusy(true)
              try {
                await onConfirm(reason.trim())
                onOpenChange(false)
                setReason("")
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? "Please wait…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
