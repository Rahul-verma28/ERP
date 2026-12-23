"use client"

import * as React from "react"
import { Camera, CameraOff, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

// Scan a barcode with the phone or laptop camera. The browser's own BarcodeDetector is used where it
// exists (Chrome on Android, Safari 17+); elsewhere the zxing reader is loaded on first use. A USB or
// Bluetooth scanner needs none of this: it types the code like a keyboard.

type Stop = () => void

interface DetectorLike { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "itf", "codabar", "qr_code"]

async function nativeDetector(): Promise<DetectorLike | null> {
  const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): DetectorLike; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector
  if (!BD) return null
  try {
    const supported = (await BD.getSupportedFormats?.()) ?? FORMATS
    const formats = FORMATS.filter((f) => supported.includes(f))
    return formats.length ? new BD({ formats }) : null
  } catch {
    return null
  }
}

/** Starts the camera into the video and calls onCode for every code read. Returns a stop function. */
async function startScan(video: HTMLVideoElement, onCode: (code: string) => void): Promise<Stop> {
  const constraints: MediaStreamConstraints = { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }
  const detector = await nativeDetector()
  if (detector) {
    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    video.srcObject = stream
    await video.play()
    let alive = true
    const tick = async () => {
      if (!alive) return
      try {
        if (video.readyState >= 2) {
          const found = await detector.detect(video)
          if (found[0]?.rawValue) onCode(found[0].rawValue)
        }
      } catch { /* a frame that could not be read */ }
      if (alive) setTimeout(tick, 150)
    }
    void tick()
    return () => { alive = false; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null }
  }
  const { BrowserMultiFormatReader } = await import("@zxing/browser")
  const reader = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 150, delayBetweenScanSuccess: 600 })
  const controls = await reader.decodeFromConstraints(constraints, video, (result) => { if (result) onCode(result.getText()) })
  return () => controls.stop()
}

function cameraError(e: unknown): string {
  const name = (e as { name?: string })?.name
  if (!window.isSecureContext) return "The camera works only on a secure (https) address."
  if (name === "NotAllowedError" || name === "SecurityError") return "Camera permission was blocked. Allow the camera for this site in the browser settings, then try again."
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device."
  if (name === "NotReadableError") return "The camera is busy in another app. Close it and try again."
  return "The camera could not start. Try again, or type the code."
}

/** True once we know this device has a camera the browser may use */
function useHasCamera() {
  const [has, setHas] = React.useState(false)
  React.useEffect(() => {
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined
    if (!md?.getUserMedia || !md.enumerateDevices) return
    md.enumerateDevices().then((list) => setHas(list.some((d) => d.kind === "videoinput"))).catch(() => setHas(false))
  }, [])
  return has
}

/**
 * A camera button that opens a scan window. With `keepOpen` the window stays open so several items can
 * be scanned one after another (billing, stock count); the same code counts again only after it leaves the camera's view.
 */
export function CameraScanButton({ onCode, keepOpen = false, title = "Scan with camera", className, size = "icon-sm", variant = "ghost" }: {
  onCode: (code: string) => void | Promise<void>
  keepOpen?: boolean
  title?: string
  className?: string
  size?: "icon-sm" | "icon" | "sm" | "default"
  variant?: "ghost" | "outline"
}) {
  const hasCamera = useHasCamera()
  const [open, setOpen] = React.useState(false)
  if (!hasCamera) return null
  return (
    <>
      <Button type="button" variant={variant} size={size} className={className} title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
        <Camera />{size === "sm" || size === "default" ? title : null}
      </Button>
      {open && <CameraScanDialog keepOpen={keepOpen} onCode={onCode} onClose={() => setOpen(false)} />}
    </>
  )
}

function CameraScanDialog({ onCode, keepOpen, onClose }: { onCode: (code: string) => void | Promise<void>; keepOpen: boolean; onClose: () => void }) {
  // The dialog mounts its content a moment after it opens, so the camera starts once the video exists
  const [el, setEl] = React.useState<HTMLVideoElement | null>(null)
  const [state, setState] = React.useState<"starting" | "live" | "error">("starting")
  const [error, setError] = React.useState("")
  const [last, setLast] = React.useState<{ code: string; at: number; count: number } | null>(null)
  const lastRef = React.useRef<{ code: string; at: number }>({ code: "", at: 0 })
  // The latest callbacks, for the camera loop that started earlier
  const handler = React.useRef(onCode)
  const closeRef = React.useRef(onClose)
  React.useEffect(() => { handler.current = onCode; closeRef.current = onClose })

  React.useEffect(() => {
    let stop: Stop | null = null
    let cancelled = false
    if (!el) return
    startScan(el, (raw) => {
      const code = raw.trim()
      if (!code) return
      const now = Date.now()
      // The camera sees a label many times a second while it is held up. Take it once; the same code
      // counts again only after it has been out of view for a moment (shown again = one more)
      const seen = lastRef.current
      if (code === seen.code && now - seen.at < 1200) { seen.at = now; return }
      lastRef.current = { code, at: now }
      navigator.vibrate?.(60)
      setLast((p) => ({ code, at: now, count: (p?.count ?? 0) + 1 }))
      void handler.current(code)
      if (!keepOpen) closeRef.current()
    })
      .then((s) => { if (cancelled) s(); else { stop = s; setState("live") } })
      .catch((e) => { if (!cancelled) { setError(cameraError(e)); setState("error") } })
    return () => { cancelled = true; stop?.() }
  }, [el, keepOpen])

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Scan a barcode</DialogTitle>
          <DialogDescription>Hold the barcode inside the box, about a hand away from the camera.</DialogDescription>
        </DialogHeader>
        <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-black">
          <video ref={setEl} muted playsInline className={cn("size-full object-cover", state !== "live" && "opacity-0")} />
          {state === "live" && <div className="pointer-events-none absolute inset-x-[12%] top-1/2 h-[38%] -translate-y-1/2 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" aria-hidden />}
          {state === "starting" && <div className="absolute inset-0 grid place-items-center text-sm text-white/80"><span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Starting the camera…</span></div>}
          {state === "error" && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white"><span><CameraOff className="mx-auto mb-2 size-8" />{error}</span></div>}
        </div>
        {keepOpen && (
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-muted-foreground" role="status" aria-live="polite">
              {last ? <>Read <span className="font-mono text-foreground">{last.code}</span> · {last.count} scanned</> : "Scan one item after another. For one more of the same, move it away and show it again."}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>Done</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
