"use client"

import * as React from "react"
import Link from "next/link"
import { Plus, ShieldCheck, Sparkles, SplitSquareHorizontal, Trash2, Users, Wand2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { InlineSave } from "@/components/save-bar"
import { SearchSelect } from "@/components/search-select"
import { NativeSelect } from "@/components/form"
import { ErrorState, NoAccess } from "@/components/page-states"
import { SettingsPage } from "@/components/settings-shell"
import { Segmented, SettingRow, SettingsCard } from "@/components/settings-parts"
import { AI_FEATURES, resetsOn, type AiSettings, type AiSettingsResponse, type QuotaRule } from "@/lib/ai"
import { api, ApiError, errorMessage } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import type { UserRow } from "@/lib/users"
import { cn } from "@/lib/utils"

// Settings › AI, the one AI page for the owner: on or off, credits left, the three features in
// plain words, how much each person may use, who used how much, and privacy tucked away. Which
// AI model answers is set by AHEAD in the Console, not here. One Save, shown only when changed.

type Draft = Omit<AiSettings, "version" | "consentedAt" | "quality"> & { acceptNotice: boolean; rules: QuotaRule[] }

export default function AiSettingsPage() {
  const { can, me } = useAuth()
  const settings = useApi<AiSettingsResponse>(can("ai.settings.view") ? "/settings/ai" : null)
  const quotas = useApi<{ data: QuotaRule[] }>(can("ai.settings.view") ? "/settings/ai/quotas" : null)
  if (!can("ai.settings.view")) {
    if (me?.modules?.ai?.status === "inactive") return <NoAccess what="AI (not part of your plan)" />
    return <NoAccess what="AI settings" />
  }
  const editable = can("ai.settings.edit")
  const error = settings.error ?? quotas.error
  return (
    <SettingsPage title="AI" description="Smart helpers that save typing. You choose which ones your team can use." actions={!editable ? <Badge variant="outline">View only</Badge> : undefined}>
      {error && (!settings.data || !quotas.data) ? (
        <ErrorState error={error} onRetry={() => void Promise.all([settings.reload(), quotas.reload()])} />
      ) : !settings.data || !quotas.data ? (
        <div className="grid gap-4">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
        </div>
      ) : (
        <Editor
          key={`${settings.data.settings.version}|${JSON.stringify(quotas.data.data)}`}
          info={settings.data}
          rules={quotas.data.data}
          editable={editable}
          onSaved={async () => void (await Promise.all([settings.reload(), quotas.reload()]))}
        />
      )}
    </SettingsPage>
  )
}

const toDraft = (s: AiSettings, rules: QuotaRule[]): Draft => ({
  enabled: s.enabled,
  acceptNotice: false,
  features: Object.fromEntries(AI_FEATURES.map((f) => [f, s.features[f] !== false])),
  allowFreeModels: s.allowFreeModels,
  hideAmounts: s.hideAmounts,
  indiaOnly: s.indiaOnly,
  historyDays: s.historyDays,
  personCapPct: s.personCapPct,
  alerts: s.alerts,
  rules: rules.map(({ roleId, userId, perPerson, monthlyCap }) => ({ roleId: roleId ?? null, userId: userId ?? null, perPerson, monthlyCap })),
})

function Editor({ info, rules, editable, onSaved }: { info: AiSettingsResponse; rules: QuotaRule[]; editable: boolean; onSaved: () => Promise<void> }) {
  const saved = React.useMemo(() => toDraft(info.settings, rules), [info, rules])
  const [draft, setDraft] = React.useState(saved)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [saving, setSaving] = React.useState(false)
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))))
  }
  const { plan, wallet } = info
  const firstOn = draft.enabled && !info.settings.consentedAt
  const settingsDirty = JSON.stringify({ ...draft, rules: undefined, acceptNotice: undefined }) !== JSON.stringify({ ...saved, rules: undefined, acceptNotice: undefined })
  const rulesDirty = JSON.stringify(draft.rules) !== JSON.stringify(saved.rules)
  const dirty = settingsDirty || rulesDirty
  const can = editable && !saving

  const check = () => {
    const out: Record<string, string> = {}
    if (firstOn && !draft.acceptNotice) out.acceptNotice = "Tick this to switch AI on"
    if (!Number.isInteger(draft.personCapPct) || draft.personCapPct < 0 || draft.personCapPct > 100) out.personCapPct = "Enter 0 to 100"
    draft.rules.forEach((r, i) => {
      if (!r.roleId && !r.userId) out[`rule${i}`] = "Pick a role or a person"
      else if (!Number.isInteger(r.monthlyCap) || r.monthlyCap < 0) out[`rule${i}`] = "Enter credits (0 or more)"
    })
    const keys = draft.rules.map((r) => r.roleId ?? `u:${r.userId}`)
    keys.forEach((k, i) => {
      if (k && keys.indexOf(k) !== i) out[`rule${i}`] = "Already has a limit above"
    })
    return out
  }

  const submit = async () => {
    const problems = check()
    setErrors(problems)
    if (Object.keys(problems).length) return toast.error("Fix the highlighted settings first.")
    setSaving(true)
    try {
      if (settingsDirty) {
        const { acceptNotice, enabled, features, allowFreeModels, hideAmounts, indiaOnly, historyDays, personCapPct, alerts } = draft
        await api.put("/settings/ai", { enabled, features, allowFreeModels, hideAmounts, indiaOnly, historyDays, personCapPct, alerts, version: info.settings.version, ...(firstOn ? { acceptNotice } : {}) })
      }
      if (rulesDirty) await api.put("/settings/ai/quotas", { rules: draft.rules.map((r) => ({ ...(r.roleId ? { roleId: r.roleId, perPerson: r.perPerson } : { userId: r.userId! }), monthlyCap: r.monthlyCap })) })
      await onSaved()
      toast.success("AI settings saved")
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : {}
      if (Object.keys(fields).length) setErrors(fields)
      toast.error(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const usedPct = wallet.allowance ? Math.min(100, Math.round(((wallet.used + wallet.reserved) / wallet.allowance) * 100)) : 100

  return (
    <div className="grid gap-4">
      <SettingsCard id="ai-on" icon={Sparkles} title="AI for your business" description="Off hides every AI button for everyone.">
        <SettingRow title="Use AI" description={info.settings.consentedAt ? `Switched on ${new Date(info.settings.consentedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : "AI stays off until the owner switches it on."}>
          <Switch aria-label="Use AI" checked={draft.enabled} onCheckedChange={(v) => set({ enabled: v })} disabled={!can} />
        </SettingRow>
        {firstOn && (
          <div className={cn("mt-2 grid gap-3 rounded-lg border border-dashed p-3 text-xs text-muted-foreground", errors.acceptNotice && "border-destructive")}>
            <p>{info.notice.text}</p>
            <label className="flex items-start gap-2 text-sm font-medium text-foreground">
              <Checkbox checked={draft.acceptNotice} onCheckedChange={(v) => set({ acceptNotice: v === true })} disabled={!can} className="mt-0.5" />
              I have read this and switch AI on for my business
            </label>
            {errors.acceptNotice && <p className="text-destructive">{errors.acceptNotice}</p>}
          </div>
        )}
        <div className="mt-3 grid gap-2 rounded-lg border p-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <span className="text-xs text-muted-foreground">AI credits left this month</span>
              <p className="text-3xl leading-tight font-bold tabular-nums">
                {formatNumber(wallet.left)} <span className="text-sm font-normal text-muted-foreground">of {formatNumber(wallet.allowance)}</span>
              </p>
            </div>
            <span className="text-xs text-muted-foreground">
              {wallet.extra.left > 0 && <>Includes {formatNumber(wallet.extra.left)} extra credits, which don&apos;t expire · </>}
              Plan credits reset {resetsOn(wallet.period)} · about 1 credit a question or bill
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className={cn("h-full", usedPct >= 90 ? "bg-warning-solid" : "bg-primary")} style={{ width: `${usedPct}%` }} />
          </div>
        </div>
      </SettingsCard>

      <SettingsCard id="features" icon={Wand2} title="What AI can do for you" description="Switch off anything your team should not use.">
        <div className="grid gap-1">
          {SHOWN_FEATURES.map((f) => {
            const inPlan = plan.features.includes(f)
            return (
              <div key={f} className={cn("flex items-center justify-between gap-4 border-t py-3 first:border-t-0 first:pt-1", !inPlan && "opacity-60")}>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{FEATURE_PLAIN[f].label}</p>
                  <p className="text-xs text-muted-foreground">{FEATURE_PLAIN[f].hint}</p>
                </div>
                {inPlan ? (
                  <Switch aria-label={FEATURE_PLAIN[f].label} checked={draft.features[f] !== false} onCheckedChange={(v) => set({ features: { ...draft.features, [f]: v } })} disabled={!can || !draft.enabled} />
                ) : (
                  <Link href="/app/billing" className="shrink-0 rounded-full border border-warning-border/60 px-2 py-0.5 text-xs font-medium text-warning ">
                    See plans
                  </Link>
                )}
              </div>
            )
          })}
        </div>
      </SettingsCard>

      <CreditSplit draft={draft} set={set} errors={errors} editable={can} allowance={plan.creditsPerMonth} />

      <UsedBy allowance={plan.creditsPerMonth} />

      <SettingsCard id="data-rules" icon={ShieldCheck} title="Privacy" description="Bank, PAN, Aadhaar and card numbers are never sent to AI.">
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-primary">Show privacy and history settings</summary>
          <div className="mt-2">
            <SettingRow title="Hide amounts from AI" description="Salary, cost price and margins are masked before any question is sent.">
              <Switch aria-label="Hide amounts from AI" checked={draft.hideAmounts} onCheckedChange={(v) => set({ hideAmounts: v })} disabled={!can} />
            </SettingRow>
            <SettingRow title="Keep my data in India" description="Only AI hosted in India answers. There are few today, so some features may stop working.">
              <Switch aria-label="Keep my data in India" checked={draft.indiaOnly} onCheckedChange={(v) => set({ indiaOnly: v })} disabled={!can} />
            </SettingRow>
            <SettingRow title="Keep chat history for" description="Older chats are deleted. Usage counts are kept for billing.">
              <Segmented
                label="Keep chat history for"
                value={String(draft.historyDays) as "30" | "90" | "365"}
                onChange={(v) => set({ historyDays: Number(v) as 30 | 90 | 365 })}
                options={[
                  ["30", "30 days"],
                  ["90", "90 days"],
                  ["365", "1 year"],
                ]}
                disabled={!can}
              />
            </SettingRow>
            <SettingRow title="Email me when credits run low" description="At 80% and 100% used, once each month, to the owner.">
              <Switch aria-label="Email credit alerts" checked={draft.alerts} onCheckedChange={(v) => set({ alerts: v })} disabled={!can} />
            </SettingRow>
          </div>
        </details>
      </SettingsCard>

      <div className={cn(dirty && "sticky bottom-3 z-10 rounded-xl border bg-background/95 px-4 pb-3 shadow-lg backdrop-blur")}>
        <InlineSave dirty={dirty} saving={saving} onDiscard={() => { setDraft(saved); setErrors({}) }} onSave={() => void submit()} saveLabel="Save changes" />
      </div>
    </div>
  )
}

/** The features built today, in plain words with an example */
const SHOWN_FEATURES = ["assistant", "capture", "search", "voice", "insights", "drafting"] as const
const FEATURE_PLAIN: Record<(typeof SHOWN_FEATURES)[number], { label: string; hint: string }> = {
  assistant: { label: "Ask AHEAD", hint: "Ask in Hindi or English: “Who owes me money?”, “Aaj ki sale?”. Answers only from your own data." },
  capture: { label: "Read supplier bills", hint: "Take a photo of a bill and the purchase form fills itself. You check, then save." },
  search: { label: "Smart search", hint: "Ctrl+K finds things by meaning, like “ticket about refund”. Uses no credits." },
  voice: { label: "Speak instead of typing", hint: "A mic in Ask AHEAD. English, Hindi or Hinglish. Nothing is recorded or kept." },
  insights: { label: "Morning summary", hint: "Each person can get a short email every morning: money owed, low stock, urgent complaints." },
  drafting: { label: "Writing help", hint: "Drafts payment reminders, follow-ups and replies. You check and send; it never sends by itself." },
}

function UsedBy({ allowance }: { allowance: number }) {
  const used = useApi<{ data: { name: string; credits: number }[] }>("/ai/usage/people")
  const rows = used.data?.data ?? []
  const top = Math.max(1, ...rows.map((r) => r.credits))
  return (
    <SettingsCard id="used-by" icon={Users} title="Who used how much this month" description="Only counts are kept, never what was asked.">
      {!used.data ? (
        <Skeleton className="h-16 rounded-lg" />
      ) : !rows.length ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">Nobody has used AI yet this month.</p>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Person</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Share of use</th>
                <th className="px-3 py-2 text-right font-medium">Credits used</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="border-t">
                  <td className="px-3 py-2.5 font-medium">{r.name}</td>
                  <td className="hidden w-1/2 px-3 py-2.5 sm:table-cell">
                    <span className="block h-1.5 overflow-hidden rounded-full bg-muted" title={`${Math.round((r.credits / Math.max(1, allowance)) * 100)}% of this month's credits`}>
                      <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (r.credits / top) * 100)}%` }} />
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(r.credits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsCard>
  )
}

function CreditSplit({ draft, set, errors, editable, allowance }: { draft: Draft; set: (p: Partial<Draft>) => void; errors: Record<string, string>; editable: boolean; allowance: number }) {
  const { can } = useAuth()
  const roles = useApi<{ data: { id: string; name: string }[] }>("/roles")
  const users = useApi<{ data: UserRow[] }>(can("tenant.member.view") ? "/users" : null)
  const people = (users.data?.data ?? []).filter((u) => u.kind === "member" && u.userId && u.status === "active")
  const options = [
    ...(roles.data?.data ?? []).map((r) => ({ value: `r:${r.id}`, label: r.name, keywords: "role" })),
    ...people.map((u) => ({ value: `u:${u.userId}`, label: u.name, keywords: `person ${u.email ?? ""} ${u.mobile ?? ""}` })),
  ]
  const nameOf = (r: QuotaRule) => options.find((o) => o.value === (r.roleId ? `r:${r.roleId}` : `u:${r.userId}`))?.label
  const update = (i: number, patch: Partial<QuotaRule>) => set({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const share = Math.floor((allowance * draft.personCapPct) / 100)
  return (
    <SettingsCard id="credit-split" icon={SplitSquareHorizontal} title="How much each person can use" description="So one person can't use the whole month. Owner and admins have no limit.">
      <SettingRow title="Each person, up to" description={`That is ${formatNumber(share)} credits a month for each person.`} error={errors.personCapPct} htmlFor="person-cap">
        <div className="flex items-center gap-2">
          <Input id="person-cap" inputMode="numeric" className="w-20 text-right tabular-nums" value={String(draft.personCapPct)} onChange={(e) => set({ personCapPct: Number(e.target.value.replace(/\D/g, "").slice(0, 3) || 0) })} disabled={!editable} />
          <span className="text-sm text-muted-foreground">%</span>
        </div>
      </SettingRow>
      <details className="mt-3" open={draft.rules.length > 0}>
      <summary className="cursor-pointer text-sm font-medium text-primary">Set a different limit for a role or a person</summary>
      <div className="mt-3 grid gap-2">
        {draft.rules.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">No different limits yet. Everyone uses the share above.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border">
            <div className="hidden grid-cols-[minmax(0,1fr)_10rem_9rem_2.5rem] gap-3 bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid">
              <span>Role or person</span>
              <span>Limit applies to</span>
              <span className="text-right">Credits a month</span>
              <span className="sr-only">Remove</span>
            </div>
            {draft.rules.map((r, i) => (
              <div key={i} className="grid gap-2 border-t px-3 py-2.5 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_10rem_9rem_2.5rem] sm:items-center sm:gap-3 sm:first:border-t">
                <SearchSelect
                  aria-label="Role or person"
                  value={r.roleId ? `r:${r.roleId}` : r.userId ? `u:${r.userId}` : ""}
                  onChange={(v) => update(i, v.startsWith("r:") ? { roleId: v.slice(2), userId: null } : { userId: v.slice(2), roleId: null, perPerson: false })}
                  options={options}
                  placeholder={nameOf(r) ?? "Pick a role or a person"}
                  searchable
                  disabled={!editable}
                />
                {r.roleId ? (
                  <NativeSelect aria-label="Limit applies to" value={r.perPerson ? "each" : "all"} onChange={(e) => update(i, { perPerson: e.target.value === "each" })} disabled={!editable}>
                    <option value="each">Each person in it</option>
                    <option value="all">The whole role together</option>
                  </NativeSelect>
                ) : (
                  <span className="text-xs text-muted-foreground">{r.userId ? "This person only" : "Pick who first"}</span>
                )}
                <Input aria-label="Credits a month" inputMode="numeric" className="text-right tabular-nums" value={String(r.monthlyCap)} onChange={(e) => update(i, { monthlyCap: Number(e.target.value.replace(/\D/g, "").slice(0, 8) || 0) })} disabled={!editable} />
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove this limit" onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })} disabled={!editable}>
                  <Trash2 />
                </Button>
                {errors[`rule${i}`] && <p className="text-xs text-destructive sm:col-span-4">{errors[`rule${i}`]}</p>}
              </div>
            ))}
          </div>
        )}
        {editable && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => set({ rules: [...draft.rules, { roleId: null, userId: null, perPerson: true, monthlyCap: share }] })} disabled={draft.rules.length >= 200}>
              <Plus /> Add a limit
            </Button>
          </div>
        )}
      </div>
      </details>
    </SettingsCard>
  )
}
