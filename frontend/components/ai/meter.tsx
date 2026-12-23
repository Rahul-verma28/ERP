import { cn } from "@/lib/utils"

/** A thin bar of how much is used: orange from 80%, red once nothing is left */
export function Meter({ pct, label, plain, className }: { pct: number; label: string; /** A share of the total, not a limit: never turns orange or red */ plain?: boolean; className?: string }) {
  const at = Math.min(100, Math.max(0, Math.round(pct)))
  return (
    <span role="progressbar" aria-label={label} aria-valuenow={at} aria-valuemin={0} aria-valuemax={100} className={cn("block h-1.5 overflow-hidden rounded-full bg-muted", className)}>
      <span className={cn("block h-full rounded-full transition-[width]", !plain && pct >= 100 ? "bg-destructive" : !plain && pct >= 80 ? "bg-warning-solid" : "bg-primary")} style={{ width: `${pct > 0 ? Math.max(2, at) : 0}%` }} />
    </span>
  )
}
