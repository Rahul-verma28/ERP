import { PieChart } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { Meter } from "@/components/ai/meter"
import { SettingsCard } from "@/components/settings-parts"
import type { AiFeature, AiMonthUse } from "@/lib/ai"
import { formatNumber } from "@/lib/format"

// Settings › AI › Where credits went: this month's credits by feature, most first.

export function CreditUses({ use, labels }: { use: AiMonthUse | null; labels: Record<AiFeature, { label: string }> }) {
  const rows = use?.features ?? []
  const total = rows.reduce((t, r) => t + r.credits, 0)
  const name = (f: string) => labels[f as AiFeature]?.label ?? "Test"
  return (
    <SettingsCard id="credit-uses" icon={PieChart} title="Where credits went" description={total ? `${formatNumber(total)} credits used this month.` : "Which feature used the most this month."}>
      {!use ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : !rows.length ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">Nobody has used AI yet this month.</p>
      ) : (
        <ul className="grid gap-3.5">
          {rows.map((r) => (
            <li key={r.feature} className="grid gap-1.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-medium">{name(r.feature)}</span>
                  <span className="text-xs text-muted-foreground"> · {formatNumber(r.times)} {r.times === 1 ? "time" : "times"}</span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {r.credits ? <>{formatNumber(r.credits)} <span className="text-xs text-muted-foreground">({Math.round((r.credits / Math.max(1, total)) * 100)}%)</span></> : <span className="text-xs text-muted-foreground">No credits used</span>}
                </span>
              </span>
              <Meter plain pct={total ? (r.credits / total) * 100 : 0} label={`Share of ${name(r.feature)}`} />
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  )
}
