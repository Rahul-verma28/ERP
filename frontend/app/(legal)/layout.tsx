import Link from "next/link"
import { ArrowLeft, ShieldCheck } from "lucide-react"

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  const year = new Date().getFullYear()

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 antialiased selection:bg-blue-100 selection:text-blue-900">
      <header className="sticky top-0 z-40 border-b border-neutral-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2 text-base font-semibold tracking-tight" aria-label="AHEAD ERP home">
            <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-b from-blue-600 to-blue-800 text-sm font-bold text-white shadow-sm">
              A
            </span>
            <span>AHEAD <span className="font-normal text-neutral-500">ERP</span></span>
          </Link>
          <div className="flex items-center gap-4 text-sm">
            <Link href="/" className="inline-flex items-center gap-1.5 text-neutral-600 hover:text-neutral-900">
              <ArrowLeft className="size-4" aria-hidden /> Back to Home
            </Link>
            <Link
              href="/signup"
              className="hidden rounded-full bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 sm:inline-block"
            >
              Start Free Trial
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        {children}
      </main>

      <footer className="border-t border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-4 px-4 py-8 text-xs text-neutral-500 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-emerald-600" aria-hidden />
            <span>© {year} AHEAD ERP. Enterprise Resource Planning for Indian Businesses.</span>
          </div>
          <div className="flex items-center gap-4 font-medium">
            <Link href="/terms" className="hover:text-neutral-900 underline-offset-4 hover:underline">
              Terms of Service
            </Link>
            <span>·</span>
            <Link href="/privacy" className="hover:text-neutral-900 underline-offset-4 hover:underline">
              Privacy Policy
            </Link>
            <span>·</span>
            <Link href="/login" className="hover:text-neutral-900 underline-offset-4 hover:underline">
              Staff Sign In
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
