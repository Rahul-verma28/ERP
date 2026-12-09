import { notFound } from "next/navigation"
import { UiShowcase } from "@/components/ui-showcase"

// Dev-only reference for the design system. Not served in production.
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound()
  return <UiShowcase />
}
