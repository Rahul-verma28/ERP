"use client"

import * as React from "react"
import { api, ApiError, errorMessage } from "@/lib/api"

// Speak instead of typing. "browser": the browser's own speech recognition (Chrome, Edge,
// Safari; free, no credits). "server": record, turn into a 16 kHz WAV here, and AHEAD's speech
// model writes it out (better Hindi/Hinglish, about 1 credit). Words go into the box; nothing is
// sent until the person presses Send. Nothing is kept.

type Mode = "server" | "browser" | null

interface SpeechResult { 0: { transcript: string }; isFinal: boolean }
interface SpeechEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: SpeechEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type RecognitionCtor = new () => Recognition

const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === "undefined") return null
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

const MAX_SECONDS = 60

/** Any recorded audio → 16 kHz mono 16-bit WAV, the format the server reads */
async function toWav(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext()
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
    const rate = 16_000
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate)
    const src = off.createBufferSource()
    src.buffer = decoded
    src.connect(off.destination)
    src.start()
    const pcm = (await off.startRendering()).getChannelData(0)
    const buf = new ArrayBuffer(44 + pcm.length * 2)
    const v = new DataView(buf)
    const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
    str(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE")
    str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
    str(36, "data"); v.setUint32(40, pcm.length * 2, true)
    for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true)
    return new Blob([buf], { type: "audio/wav" })
  } finally {
    void ctx.close()
  }
}

const micError = (e: unknown) => {
  const name = e instanceof DOMException ? e.name : typeof e === "string" ? e : ""
  if (name === "NotAllowedError" || name === "not-allowed" || name === "service-not-allowed") return "The browser blocked the mic. Click the lock icon in the address bar and allow the microphone."
  if (name === "NotFoundError" || name === "audio-capture") return "No microphone found on this device."
  if (name === "no-speech") return "Didn't hear anything. Tap the mic and speak."
  if (name === "network") return "Speech needs the internet. Check the connection and try again."
  return errorMessage(e)
}

export function useVoice(wanted: Mode, onText: (text: string) => void) {
  // When AHEAD's speech model is not reachable, the browser's own speech takes over for this visit
  const [fellBack, setFellBack] = React.useState(false)
  const mode: Mode = wanted === "server" && fellBack ? "browser" : wanted
  const [state, setState] = React.useState<"idle" | "listening" | "working">("idle")
  const [seconds, setSeconds] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)
  const stopRef = React.useRef<(() => void) | null>(null)
  // Cancel: stop listening and throw away what was heard
  const cancelled = React.useRef(false)
  const textRef = React.useRef(onText)
  React.useEffect(() => {
    textRef.current = onText
  })

  const supported = mode === "server" ? typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" : mode === "browser" ? !!recognitionCtor() : false

  React.useEffect(() => () => stopRef.current?.(), [])

  // Seconds counter and the 60-second cap while listening
  React.useEffect(() => {
    if (state !== "listening") return
    const started = Date.now()
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000)
      setSeconds(s)
      if (s >= MAX_SECONDS) stopRef.current?.()
    }, 250)
    return () => clearInterval(t)
  }, [state])

  const startBrowser = () => {
    const Ctor = recognitionCtor()!
    const r = new Ctor()
    r.lang = "en-IN"
    r.interimResults = true
    r.continuous = false
    let finalText = ""
    r.onresult = (e) => {
      if (cancelled.current) return
      let interim = ""
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) finalText += res[0].transcript
        else interim += res[0].transcript
      }
      textRef.current((finalText + interim).trim())
    }
    r.onerror = (e) => {
      if (e.error !== "aborted") setError(micError(e.error))
    }
    r.onend = () => {
      stopRef.current = null
      setState("idle")
    }
    stopRef.current = () => (cancelled.current ? r.abort() : r.stop())
    r.start()
    setState("listening")
  }

  const startServer = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const rec = new MediaRecorder(stream)
    const chunks: Blob[] = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop())
      stopRef.current = null
      if (cancelled.current) return setState("idle")
      setState("working")
      try {
        const wav = await toWav(new Blob(chunks, { type: rec.mimeType }))
        const out = await api.upload<{ text: string }>("/ai/voice", wav, "question.wav")
        textRef.current(out.text)
      } catch (e) {
        if (e instanceof ApiError && e.code === "PROVIDER_UNAVAILABLE" && recognitionCtor()) {
          setFellBack(true)
          setError("AHEAD's speech service is busy, so your browser's own speech is used now. Tap the mic and speak again.")
        } else setError(micError(e))
      } finally {
        setState("idle")
      }
    }
    stopRef.current = () => rec.state !== "inactive" && rec.stop()
    rec.start()
    setState("listening")
  }

  const toggle = async () => {
    if (state === "listening") return stopRef.current?.()
    if (state !== "idle" || !supported) return
    setError(null)
    setSeconds(0)
    cancelled.current = false
    try {
      if (mode === "server") await startServer()
      else startBrowser()
    } catch (e) {
      setError(micError(e))
      setState("idle")
    }
  }

  const cancel = () => {
    if (state !== "listening") return
    cancelled.current = true
    stopRef.current?.()
  }

  return { supported, state, seconds, error, toggle, cancel, clearError: () => setError(null) }
}
