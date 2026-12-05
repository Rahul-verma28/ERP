"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { PageLoading } from "@/components/page-states"
import { useAuth } from "@/lib/auth"

// AI has two screens now: Ask AHEAD for everyone, Settings › AI (with usage) for the owner.
// The old usage page and module links land on the right one.
export default function AiHome() {
  const { can } = useAuth()
  const router = useRouter()
  const to = can("ai.settings.view") ? "/app/settings/ai" : "/app/m/ai/assistant"
  React.useEffect(() => router.replace(to), [router, to])
  return <PageLoading />
}
