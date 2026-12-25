"use client"

import * as React from "react"
import { toast } from "sonner"
import Link from "next/link"
import { ImageIcon } from "lucide-react"
import { BrandingStep } from "@/components/setup/branding-step"
import { SettingsStepPage } from "@/components/settings-step-page"
import { LogoUpload } from "@/components/logo-upload"
import { InlineSave } from "@/components/save-bar"
import type { SetupTenant } from "@/components/setup/wizard"
import { api, errorMessage } from "@/lib/api"

export default function BrandingSettingsPage() {
  return (
    <SettingsStepPage
      title="Branding"
      description="Logo, colour theme and font for everyone in the business. Light, dark or system is each person's own switch in the top bar."
      stepKey="branding"
      Step={BrandingStep}
      before={(p) => <LogoCard {...p} />}
    />
  )
}

function LogoCard({ tenant, refresh, readOnly }: { tenant: SetupTenant; refresh: () => Promise<void>; readOnly: boolean }) {
  const savedUrl = tenant.logoUrl ?? ""
  const [logo, setLogo] = React.useState(savedUrl)
  const [saving, setSaving] = React.useState(false)
  const save = async (url: string) => {
    setSaving(true)
    try {
      await api.patch("/tenant", { logoUrl: url || null, expectedUpdatedAt: tenant.updatedAt })
      await refresh()
      toast.success(url ? "Logo saved" : "Logo removed")
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section id="logo" className="grid gap-3 ui-surface p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <ImageIcon className="size-4" aria-hidden />
        </span>
        <div>
          <h2 className="text-base font-semibold">Logo</h2>
          <p className="text-xs text-muted-foreground">
            Printed on invoices and shown in the menu. PNG, JPG or WebP; it&apos;s resized for you.{" "}
            <Link href="/app/settings/documents" className="font-semibold text-primary hover:underline">
              See it on an invoice
            </Link>
          </p>
        </div>
      </div>
      <LogoUpload value={logo} onChange={setLogo} disabled={readOnly || saving} />
      <InlineSave dirty={logo !== savedUrl} saving={saving} onDiscard={() => setLogo(savedUrl)} onSave={() => void save(logo)} saveLabel={logo ? "Save logo" : "Remove logo"} />
    </section>
  )
}
