"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

/** Top right of the sign-in page: the way to a free trial for someone who landed here first */
export function AuthCorner() {
  if (usePathname() !== "/login") return null
  return (
    <>
      New to AHEAD?{" "}
      <Link href="/signup" className="font-semibold text-primary hover:underline">
        Start free trial
      </Link>
    </>
  )
}
