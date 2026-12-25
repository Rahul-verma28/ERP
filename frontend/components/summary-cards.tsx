import type { LucideIcon } from "lucide-react"

// The number cards over a list. They are the same cards record pages and reports show.

export interface SummaryCard { label: string; value: number | string; hint?: string; color: string; icon: LucideIcon; href?: string }

export { StatCards as SummaryCards } from "@/components/ui/blocks"

/** "40% of total" */
export const share = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}% of total` : "—")
