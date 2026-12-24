import { notFound } from "next/navigation"

// Every module has its own pages; any other name is a wrong link
export default function UnknownModule() {
  notFound()
}
