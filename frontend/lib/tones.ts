// Colour tones for status pills, stage dots and bars across the ERP. Built on the semantic
// status tokens in app/globals.css, so light, dark and tenant themes stay consistent.
// Keys keep their old names (emerald, amber, ...) so existing <Pill color="..."> calls still work;
// the names map to roles: emerald = success, amber = warning, rose = danger, blue = info,
// violet = highlight, cyan = info, orange = warning, slate = neutral.

export const TONES: Record<string, { pill: string; dot: string; bar: string; soft: string; text: string }> = {
  slate: { pill: "bg-muted text-muted-foreground", dot: "bg-muted-foreground", bar: "bg-muted-foreground", soft: "bg-muted/50", text: "text-muted-foreground" },
  blue: { pill: "bg-info-subtle text-info", dot: "bg-info-solid", bar: "bg-info-solid", soft: "bg-info-subtle/60", text: "text-info" },
  violet: { pill: "bg-highlight-subtle text-highlight", dot: "bg-highlight-solid", bar: "bg-highlight-solid", soft: "bg-highlight-subtle/60", text: "text-highlight" },
  amber: { pill: "bg-warning-subtle text-warning", dot: "bg-warning-solid", bar: "bg-warning-solid", soft: "bg-warning-subtle/60", text: "text-warning" },
  orange: { pill: "bg-warning-subtle text-warning", dot: "bg-warning-solid", bar: "bg-warning-solid", soft: "bg-warning-subtle/60", text: "text-warning" },
  emerald: { pill: "bg-success-subtle text-success", dot: "bg-success-solid", bar: "bg-success-solid", soft: "bg-success-subtle/60", text: "text-success" },
  rose: { pill: "bg-danger-subtle text-danger", dot: "bg-danger-solid", bar: "bg-danger-solid", soft: "bg-danger-subtle/60", text: "text-danger" },
  cyan: { pill: "bg-info-subtle text-info", dot: "bg-info-solid", bar: "bg-info-solid", soft: "bg-info-subtle/60", text: "text-info" },
}
export type Tone = keyof typeof TONES
export const tone = (color: string | null | undefined) => TONES[color ?? "slate"] ?? TONES.slate
