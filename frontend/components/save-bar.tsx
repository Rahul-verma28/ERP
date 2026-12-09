"use client"

import * as React from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DiscardChangesDialog } from "@/components/form"
import { useUnsavedChanges } from "@/lib/use-unsaved"
import { cn } from "@/lib/utils"

// The bar that rises from the bottom of a settings page once something changed: Discard puts the
// saved values back, Save sends them. Nothing is saved while you flip switches or type, and
// leaving the page with changes asks first.


/** The same, inside a card: a row with Discard and Save that shows only once something changed */
export function InlineSave({ dirty, saving, onSave, onDiscard, saveLabel = "Save", disabled, className }: {
  dirty: boolean
  saving?: boolean
  onSave: () => void
  onDiscard: () => void
  saveLabel?: string
  disabled?: boolean
  className?: string
}) {
  const guard = useUnsavedChanges(dirty && !saving)
  return (
    <>
      {dirty && (
        <div className={cn("flex flex-wrap items-center justify-end gap-2 border-t pt-3", className)}>
          <span className="mr-auto flex items-center gap-2 text-xs font-medium text-warning "><span className="size-1.5 rounded-full bg-warning-solid" />Not saved yet</span>
          <Button type="button" size="sm" variant="ghost" onClick={onDiscard} disabled={saving}>Discard</Button>
          <Button type="button" size="sm" onClick={onSave} disabled={saving || disabled}>{saving && <Loader2 className="animate-spin" />} {saving ? "Saving…" : saveLabel}</Button>
        </div>
      )}
      <DiscardChangesDialog open={guard.leaving} onKeep={guard.stay} onDiscard={guard.leave} />
    </>
  )
}
