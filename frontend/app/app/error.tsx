"use client"

import * as React from "react"
import { PageError } from "@/components/page-states"

// A screen that broke while drawing: the menu stays, and Retry draws the screen again.
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  React.useEffect(() => {
    console.error(error)
  }, [error])
  return <PageError error={new Error("Something on this page went wrong. Your saved data is safe.")} onRetry={() => retry()} />
}
