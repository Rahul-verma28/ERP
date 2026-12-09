"use client"

import { CreditNoteList } from "@/components/credit-notes"
import { NoAccessPage } from "@/components/page-states"
import { useAuth } from "@/lib/auth"

export default function Page() {
  const { can } = useAuth()
  if (!can("billing.credit_note.view")) return <NoAccessPage title="Debit notes" permission="billing.credit_note.view" />
  return <CreditNoteList kind="debit_note" />
}
