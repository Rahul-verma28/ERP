"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatPaise } from "@/lib/format"
import { code128Path } from "@/lib/code128"
import { PageError } from "@/components/page-states"

// Barcode labels for items: name, price and a Code 128 barcode of the item's barcode (or SKU).
// Either A4 sheets of 3 × 8 labels, or one label per page for a thermal label printer (50 × 25,
// 38 × 25 or 100 × 50 mm rolls). The chosen size is remembered on this computer.

interface LabelItem { id: string; name: string; pricePaise: number; barcode: string | null; sku: string | null; unit: string }

type SizeKey = "a4" | "50x25" | "38x25" | "100x50"
const SIZES: { key: SizeKey; label: string; hint: string; w?: number; h?: number }[] = [
  { key: "a4", label: "A4 sheet, 24 labels", hint: "Any office printer, on A4 sticker sheets of 3 × 8" },
  { key: "50x25", label: "50 × 25 mm roll", hint: "The usual thermal label for shops", w: 50, h: 25 },
  { key: "38x25", label: "38 × 25 mm roll", hint: "Small items: jewellery, cosmetics, medicine", w: 38, h: 25 },
  { key: "100x50", label: "100 × 50 mm roll", hint: "Big boxes, cartons and shelves", w: 100, h: 50 },
]
const SIZE_KEY = "ahead.labels.size"

function Bars({ text, className = "h-9" }: { text: string; className?: string }) {
  const bars = code128Path(text, 1, 34)
  if (!bars) return <p className="text-[9px] text-red-600">Can&apos;t print this code</p>
  return (
    <svg viewBox={`0 0 ${bars.width} ${bars.height}`} className={`w-full ${className}`} preserveAspectRatio="none" role="img" aria-label={`Barcode ${text}`}>
      <path d={bars.d} fill="#000" />
    </svg>
  )
}

/** One label on a thermal roll: exact size, nothing outside it */
function RollLabel({ it, size, shop }: { it: LabelItem; size: (typeof SIZES)[number]; shop?: string }) {
  const code = it.barcode || it.sku
  const big = size.key === "100x50"
  const small = size.key === "38x25"
  return (
    <div
      className="label-roll flex flex-col justify-between overflow-hidden bg-white text-black outline outline-1 outline-dashed outline-neutral-300 print:outline-none"
      style={{ width: `${size.w}mm`, height: `${size.h}mm`, padding: big ? "2.5mm 3mm" : "1.2mm 1.6mm" }}
    >
      {big && shop && <p className="truncate text-[10px] leading-tight text-neutral-700">{shop}</p>}
      <p className={`${big ? "line-clamp-2 text-sm" : "truncate"} font-semibold leading-tight`} style={big ? undefined : { fontSize: small ? "6.5pt" : "7.5pt" }}>{it.name}</p>
      <p className="font-bold leading-none" style={{ fontSize: big ? "15pt" : small ? "7.5pt" : "9pt" }}>{formatPaise(it.pricePaise)}{big && <span className="text-[10px] font-normal"> / {it.unit}</span>}</p>
      {code ? (
        <div>
          <Bars text={code} className={big ? "h-[14mm]" : small ? "h-[8mm]" : "h-[8.5mm]"} />
          <p className="text-center font-mono leading-none tracking-wider" style={{ fontSize: big ? "8pt" : "5.5pt" }}>{code}</p>
        </div>
      ) : <p className="text-[7pt] text-red-600">No barcode</p>}
    </div>
  )
}

function Labels() {
  const params = useSearchParams()
  const { me } = useAuth()
  const ids = (params.get("ids") ?? "").split(",").filter(Boolean).slice(0, 100)
  const [items, setItems] = React.useState<LabelItem[] | null>(null)
  const [copies, setCopies] = React.useState(params.get("copies") ?? "1")
  // Read once on the client; nothing size-related renders until the items have loaded
  const [sizeKey, setSizeKey] = React.useState<SizeKey>(() => {
    const saved = typeof window === "undefined" ? null : (window.localStorage.getItem(SIZE_KEY) as SizeKey | null)
    return saved && SIZES.some((s) => s.key === saved) ? saved : "a4"
  })
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    Promise.all(ids.map((id) => api.get<LabelItem>(`/items/${id}`)))
      .then(setItems)
      .catch((e) => setError(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  if (error) return <PageError error={new Error(error)} />
  if (!items) return <p className="p-6 text-sm text-neutral-500">Loading…</p>
  const size = SIZES.find((s) => s.key === sizeKey) ?? SIZES[0]
  const roll = size.key !== "a4"
  const n = Math.min(Math.max(Number(copies) || 1, 1), 100)
  const labels = items.flatMap((it) => Array.from({ length: n }, () => it))
  const missing = items.filter((it) => !it.barcode && !it.sku)
  const choose = (k: SizeKey) => { setSizeKey(k); window.localStorage.setItem(SIZE_KEY, k) }

  return (
    <div className="min-h-svh bg-neutral-100 p-4 text-neutral-900 [color-scheme:light] print:bg-white print:p-0">
      {/* The printer gets the label's own page size, so a thermal printer feeds one label per page */}
      {roll && <style>{`@media print { @page { size: ${size.w}mm ${size.h}mm; margin: 0 } .label-roll { break-after: page; page-break-after: always } .label-roll:last-child { break-after: auto; page-break-after: auto } }`}</style>}
      <div className="mx-auto mb-4 grid max-w-[210mm] gap-3 print:hidden">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-medium">{labels.length} label{labels.length === 1 ? "" : "s"} · {size.label}</p>
            <p className="text-xs text-neutral-500">{size.hint}</p>
            {missing.length > 0 && <p className="text-xs text-red-600">No barcode or SKU: {missing.map((m) => m.name).join(", ")}. Open the item and use Generate next to Barcode.</p>}
          </div>
          <div className="flex items-end gap-2">
            <label className="grid gap-1 text-xs">Label size
              <select value={sizeKey} onChange={(e) => choose(e.target.value as SizeKey)} className="h-9 rounded-md border border-neutral-300 bg-white px-2 text-sm text-neutral-900">
                {SIZES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs">Copies of each<Input inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value.replace(/\D/g, "").slice(0, 3))} className="h-9 w-20 bg-white text-neutral-900" /></label>
            <Button onClick={() => window.print()}><Printer /> Print</Button>
          </div>
        </div>
        {roll && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">In the print window pick your label printer, set paper to {size.w} × {size.h} mm and margins to None. Each label prints on its own.</p>}
      </div>
      {roll ? (
        <div className="mx-auto flex max-w-[210mm] flex-wrap gap-2 print:block print:max-w-none">
          {labels.map((it, i) => <RollLabel key={i} it={it} size={size} shop={me?.tenant?.name} />)}
        </div>
      ) : (
        <div className="mx-auto grid max-w-[210mm] grid-cols-3 gap-0 bg-white print:max-w-none">
          {labels.map((it, i) => {
            const code = it.barcode || it.sku
            return (
              <div key={i} className="flex h-[37mm] flex-col justify-between overflow-hidden border border-dashed border-neutral-300 p-2 text-black print:break-inside-avoid print:border-neutral-200">
                <p className="truncate text-[10px] text-neutral-600">{me?.tenant?.name}</p>
                <p className="line-clamp-2 text-xs font-semibold leading-tight">{it.name}</p>
                <p className="text-sm font-bold">{formatPaise(it.pricePaise)}<span className="text-[10px] font-normal"> / {it.unit}</span></p>
                {code ? <><Bars text={code} /><p className="text-center font-mono text-[9px] tracking-wider">{code}</p></> : <p className="text-[9px] text-red-600">No barcode</p>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function LabelsPage() {
  return (
    <React.Suspense>
      <Labels />
    </React.Suspense>
  )
}
