import { getRecordISODate, type PanelRecord } from "./db"
import { calculateSutta, canonicalPanel } from "./predictor/panel-utils"

export const OPEN_BATCHES = [
  { label: "Day 1", markets: ["Sridevi", "Madhur Day", "Time Bazar"] },
  { label: "Day 2", markets: ["Milan Day", "Rajdhani Day", "Kalyan"] },
  { label: "Night 1", markets: ["Sridevi Night", "Milan Night", "Madhur Night"] },
  { label: "Night 2", markets: ["Milan Night", "Rajdhani Night", "Kalyan Night", "Main Bazar"] },
] as const

// Match the bot's 30+30+30 ticket before it shuffles the slip.
export function top30Dp(preferred: string[], ranked: string[]) {
  const panels = [...new Set([...preferred, ...ranked])]
    .filter(panel => new Set(panel).size === 2).slice(0, 30)
  if (new Set(preferred).size !== 20 || panels.length !== 30) throw new Error("Incomplete Open DP ranking.")
  return panels
}

export function liveOpenPanels(payload: unknown, date: string, markets: readonly string[]) {
  if (!payload || typeof payload !== "object" || !("results" in payload) || !Array.isArray(payload.results)) {
    throw new Error("Invalid live results response.")
  }
  const panels: Record<string, string> = {}
  for (const market of markets) {
    const id = market.toLowerCase().replaceAll(" ", "-")
    const rows = payload.results.filter(row => row?.market_id === id && row.result_date === date)
    if (rows.length !== 1) continue
    const { open_panel, open_digit, status } = rows[0]
    if (typeof open_panel === "string" && canonicalPanel(open_panel) === open_panel &&
      calculateSutta(open_panel) === open_digit && ["open", "closed", "corrected"].includes(status)) {
      panels[market] = open_panel
    }
  }
  return panels
}

export function replayOpens(
  date: string, markets: readonly string[], histories: Record<string, PanelRecord[]>,
  rows: ReturnType<typeof repeatedDp> | null,
  live: Record<string, string> = {},
) {
  return markets.map(market => {
    const draw = histories[market]?.find(row => getRecordISODate(row) === date)
    const panel = live[market] || draw?.openPanel || null
    const match = rows?.find(row => row.panel === panel)
    return {
      market, panel, digit: panel ? calculateSutta(panel) : null,
      count: match?.markets.length ?? 0,
      hit: match?.markets.includes(market) ?? false,
    }
  })
}

export function repeatedDp(lists: Record<string, string[]>) {
  const matches = new Map<string, string[]>()
  for (const [market, panels] of Object.entries(lists)) {
    for (const panel of new Set(panels)) {
      const markets = matches.get(panel) ?? []
      markets.push(market)
      matches.set(panel, markets)
    }
  }
  return [...matches].filter(([, markets]) => markets.length >= 2)
    .map(([panel, markets]) => ({ panel, markets }))
    .sort((a, b) => b.markets.length - a.markets.length || a.panel.localeCompare(b.panel))
}
