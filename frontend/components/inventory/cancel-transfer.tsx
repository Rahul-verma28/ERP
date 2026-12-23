"use client"

import { toast } from "sonner"
import { ConfirmDialog } from "@/components/common"
import { api, errorMessage } from "@/lib/api"
import type { StockEntry } from "@/lib/inventory"

/** Goods on the way did not leave, or came back: the stock returns to where it was sent from */
export function CancelTransferDialog({ entry, onClose, onDone }: { entry: StockEntry | null; onClose: () => void; onDone: (e: StockEntry) => void }) {
  return (
    <ConfirmDialog
      open={!!entry}
      onOpenChange={(o) => !o && onClose()}
      title="Cancel this transfer?"
      description={`The stock goes back to ${entry?.location ?? "the warehouse it left"}. The transfer stays on record as cancelled.`}
      confirmLabel="Cancel transfer"
      destructive
      onConfirm={async () => {
        try {
          const saved = await api.post<StockEntry>(`/stock/entries/${entry!.id}/cancel`)
          toast.success(`Transfer cancelled. Stock is back at ${entry!.location}.`)
          onDone(saved)
        } catch (e) {
          toast.error(errorMessage(e))
          throw e
        }
      }}
    />
  )
}
