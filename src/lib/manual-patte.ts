import { canonicalPanel } from "./predictor/panel-utils"
import { repeatedDp } from "./repeated-dp"

export type ManualSort = "most" | "least" | "patta"

// Accept plain lists as well as the app's own copy separators and WhatsApp
// text styles. Never fish three digits out of a malformed token or a stake.
const separators = /[\s,;|/\\=!•—–-]+/
export function parsePatteBlock(text: string) {
  const panels = new Set<string>()
  const invalid = new Set<string>()
  const content = text.replace(/\r\n?/g, "\n").trim().split("\n").map(line => line.trim()).join("\n")
    .replace(/^(```|\*|_)([\s\S]+?)\1$/gm, "$2")
  for (const token of content.split(separators).filter(Boolean)) {
    const panel = canonicalPanel(token)
    if (panel) panels.add(panel)
    else invalid.add(token)
  }
  return { panels: [...panels], invalid: [...invalid] }
}

export function sortManualRows(rows: ReturnType<typeof repeatedDp>, sort: ManualSort) {
  return [...rows].sort((a, b) => {
    const count = sort === "patta" ? 0 : a.markets.length - b.markets.length
    return (sort === "most" ? -count : count) || a.panel.localeCompare(b.panel)
  })
}
