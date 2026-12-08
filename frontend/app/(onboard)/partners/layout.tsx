import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Become an AHEAD partner or vendor",
  description:
    "Bring shops and businesses onto AHEAD ERP and earn as they grow. Refer businesses as a vendor, or resell AHEAD to your clients as a partner.",
  alternates: { canonical: "/partners" },
}

export default function PartnersLayout({ children }: { children: React.ReactNode }) {
  return children
}
