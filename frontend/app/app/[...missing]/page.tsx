import { notFound } from "next/navigation"

// A wrong link inside the app shows "Not found" with the menu still there
export default function MissingPage() {
  notFound()
}
