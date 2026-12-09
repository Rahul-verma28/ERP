"use client"

import * as React from "react"
import { createPortal } from "react-dom"

// One tooltip for the whole app: any link or button carrying a `title` (mostly icon actions in
// table rows) shows the same dark tooltip as <Tip> on hover or keyboard focus, instead of the
// browser's slow grey box. The title moves to `data-tip` so the browser box never shows, and to
// aria-label when the control has no name of its own.

const SELECTOR = "a[title], button[title], [role='button'][title], a[data-tip], button[data-tip], [role='button'][data-tip]"
const DELAY = 350

interface Shown {
  text: string
  x: number
  y: number
  below: boolean
}

function claim(el: HTMLElement): string | null {
  const title = el.getAttribute("title")
  if (title) {
    el.setAttribute("data-tip", title)
    el.removeAttribute("title")
    if (!el.getAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", title)
  }
  return el.getAttribute("data-tip")
}

export function AutoTips() {
  const [shown, setShown] = React.useState<Shown | null>(null)
  const timer = React.useRef<number | undefined>(undefined)
  const current = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current)
      current.current = null
      setShown(null)
    }
    const show = (el: HTMLElement, now: boolean) => {
      const text = claim(el)
      if (!text || el.closest("[data-no-auto-tip]")) return
      window.clearTimeout(timer.current)
      current.current = el
      const place = () => {
        if (current.current !== el || !el.isConnected) return
        const r = el.getBoundingClientRect()
        const below = r.top < 44
        setShown({ text, x: r.left + r.width / 2, y: below ? r.bottom + 6 : r.top - 6, below })
      }
      if (now) place()
      else timer.current = window.setTimeout(place, DELAY)
    }
    const over = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.(SELECTOR) as HTMLElement | null
      if (!el) return
      if (el === current.current) return
      show(el, false)
    }
    const out = (e: PointerEvent) => {
      const el = current.current
      if (!el) return
      const to = e.relatedTarget as Node | null
      if (to && el.contains(to)) return
      hide()
    }
    const focus = (e: FocusEvent) => {
      const el = (e.target as Element | null)?.closest?.(SELECTOR) as HTMLElement | null
      if (el && (el as HTMLElement).matches(":focus-visible")) show(el, true)
    }
    document.addEventListener("pointerover", over, true)
    document.addEventListener("pointerout", out, true)
    document.addEventListener("focusin", focus, true)
    document.addEventListener("focusout", hide, true)
    document.addEventListener("pointerdown", hide, true)
    document.addEventListener("keydown", hide, true)
    window.addEventListener("scroll", hide, true)
    return () => {
      document.removeEventListener("pointerover", over, true)
      document.removeEventListener("pointerout", out, true)
      document.removeEventListener("focusin", focus, true)
      document.removeEventListener("focusout", hide, true)
      document.removeEventListener("pointerdown", hide, true)
      document.removeEventListener("keydown", hide, true)
      window.removeEventListener("scroll", hide, true)
      window.clearTimeout(timer.current)
    }
  }, [])

  if (!shown) return null
  return createPortal(
    <div
      role="tooltip"
      className="pointer-events-none fixed z-tooltip max-w-64 animate-in rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-md fade-in-0 zoom-in-95"
      style={{ left: shown.x, top: shown.y, transform: `translate(-50%, ${shown.below ? "0" : "-100%"})` }}
    >
      {shown.text}
    </div>,
    document.body
  )
}
