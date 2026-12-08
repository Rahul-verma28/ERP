"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

// Shared pieces of the signup flow and the setup wizard (Phase 1 wireframes 1.x / 2.x).

/** Six boxes for a one-time code: typing advances, paste fills all, backspace goes back. */
export function OtpInput({ value, onChange, onComplete, invalid, disabled, size = "lg", autoFocus = true }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; invalid?: boolean; disabled?: boolean; /** lg 52×60, md 44×50 (sign-in code), sm 38×44 (setup cards), fill: six equal boxes across the width (signup) */ size?: "lg" | "md" | "sm" | "fill"; autoFocus?: boolean }) {
  const refs = React.useRef<(HTMLInputElement | null)[]>([])
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? "")
  const update = (next: string) => {
    const clean = next.replace(/\D/g, "").slice(0, 6)
    onChange(clean)
    if (clean.length === 6) onComplete?.(clean)
  }
  return (
    <div className={cn(size === "fill" ? "grid grid-cols-6 gap-2.5" : "flex", size === "sm" ? "gap-1.5" : size === "md" ? "gap-2" : "gap-2.5")} role="group" aria-label="6-digit code">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el
          }}
          name={i === 0 ? "otp" : undefined}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid || undefined}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={6}
          disabled={disabled}
          value={d}
          autoFocus={autoFocus && i === 0}
          className={cn(
            "rounded-[10px] border border-input bg-card text-center font-bold tabular-nums outline-none transition focus:border-primary focus:ring-3 focus:ring-primary/20 aria-invalid:border-destructive",
            size === "fill" ? "h-14 w-full min-w-0 rounded-xl text-2xl" : size === "lg" ? "h-[60px] w-[52px] text-2xl" : size === "md" ? "h-[50px] w-11 text-xl" : "h-11 w-[38px] min-w-0 shrink rounded-lg text-lg"
          )}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, "")
            if (typed.length > 1) {
              // Paste or SMS autofill into one box
              update(typed)
              refs.current[Math.min(5, typed.length)]?.focus()
              return
            }
            const next = digits.slice()
            next[i] = typed
            update(next.join(""))
            if (typed && i < 5) refs.current[i + 1]?.focus()
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus()
            if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus()
            if (e.key === "ArrowRight" && i < 5) refs.current[i + 1]?.focus()
          }}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  )
}

/** Pill-style single/multi choice that behaves like a radio or checkbox for keyboards. */
export function ChoiceChip({ selected, onClick, children, className, role = "radio" }: { selected: boolean; onClick: () => void; children: React.ReactNode; className?: string; role?: "radio" | "checkbox" }) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        "min-h-9 rounded-lg border px-3 py-1.5 text-left text-[13px] font-medium transition hover:border-primary/60 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
        selected ? "border-primary bg-accent font-semibold text-accent-foreground" : "border-input bg-card",
        className
      )}
    >
      {children}
    </button>
  )
}

/**
 * Signup's steps once the mobile is verified; nothing is counted before the code, so a visitor
 * never meets a long list on the first screen. The last one makes the workspace.
 */
export const ONBOARD_STEPS = ["Your business", "About your business", "What you need"] as const

/** "Step 2 of 3 · About your business" with one bar per step */
export function OnboardProgress({ current, className }: { /** 1-based */ current: number; className?: string }) {
  return (
    <div className={cn("grid gap-2", className)}>
      <p className="text-xs font-medium text-muted-foreground">
        <span className="font-semibold text-primary">
          Step {current} of {ONBOARD_STEPS.length}
        </span>{" "}
        · {ONBOARD_STEPS[current - 1]}
      </p>
      <div className="flex gap-1.5" aria-hidden>
        {ONBOARD_STEPS.map((s, i) => (
          <span key={s} className={cn("h-1 flex-1 rounded-full transition-colors", i < current ? "bg-primary" : "bg-border")} />
        ))}
      </div>
    </div>
  )
}
