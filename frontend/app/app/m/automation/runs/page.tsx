import { redirect } from "next/navigation"

// The run log is now "What was sent"
export default function OldRunsPage() {
  redirect("/app/m/automation/sent")
}
