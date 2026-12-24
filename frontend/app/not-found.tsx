import type { Metadata } from "next"
import Link from "next/link"
import { buttonVariants } from "@/components/ui/button"

export const metadata: Metadata = { title: "Not found" }

export default function NotFound() {
  return (
    <main className="grid min-h-svh place-items-center bg-background p-6 text-center">
      <div className="grid justify-items-center gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Not found</h1>
        <p className="max-w-sm text-sm text-muted-foreground">This page doesn&apos;t exist, or the link is wrong.</p>
        <Link href="/" className={buttonVariants({ className: "mt-3" })}>Go to the home page</Link>
      </div>
    </main>
  )
}
