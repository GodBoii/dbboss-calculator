import { getRecordISODate, type PanelRecord } from "./db"
import type { MarketSide } from "./market-schedule"
import { calculateSutta, canonicalPanel } from "./predictor/panel-utils"

export const DP_BATCHES = [
  { label: "Midday", markets: ["Sridevi", "Madhur Day", "Time Bazar"] },
  { label: "Afternoon", markets: ["Milan Day", "Rajdhani Day", "Kalyan"] },
  { label: "Evening", markets: ["Sridevi Night", "Milan Night", "Madhur Night"] },
  { label: "Late Night", markets: ["Milan Night", "Rajdhani Night", "Kalyan Night", "Main Bazar"] },
] as const

// Match the bot's 30+30+30 ticket before it shuffles the slip.
export function top30Dp(preferred: string[], ranked: string[]) {
  const panels = [...new Set([...preferred, ...ranked])]
    .filter(panel => new Set(panel).size === 2).slice(0, 30)
  if (new Set(preferred).size !== 20 || panels.length !== 30) throw new Error("Incomplete DP ranking.")
  return panels
}

export function livePanels(payload: unknown, date: string, markets: readonly string[], side: MarketSide = "open") {
  if (!payload || typeof payload !== "object" || !("results" in payload) || !Array.isArray(payload.results)) {
    throw new Error("Invalid live results response.")
  }
  const panels: Record<string, string> = {}
  for (const market of markets) {
    const id = market.toLowerCase().replaceAll(" ", "-")
    const rows = payload.results.filter(row => row?.market_id === id && row.result_date === date)
    if (rows.length !== 1) continue
    const row = rows[0]
    const panel = row[side + "_panel"]
    const digit = row[side + "_digit"]
    if (row.status !== "closed" && row.status !== "corrected" && !(side === "open" && row.status === "open")) continue
    if (typeof panel === "string" && canonicalPanel(panel) === panel && calculateSutta(panel) === digit) {
      panels[market] = panel
    }
  }
  return panels
}

export function scoreDraws(
  date: string, markets: readonly string[], histories: Record<string, PanelRecord[]>,
  rows: ReturnType<typeof repeatedDp> | null,
  live: Record<string, string> = {}, side: MarketSide = "open",
) {
  return markets.map(market => {
    const draw = histories[market]?.find(row => getRecordISODate(row) === date)
    const panel = live[market] || draw?.[side === "open" ? "openPanel" : "closePanel"] || null
    return scorePanel(market, panel, rows)
  })
}

export function scorePanel(market: string, panel: string | null, rows: ReturnType<typeof repeatedDp> | null) {
  const match = rows?.find(row => row.panel === panel)
  return {
    market, panel, digit: panel ? calculateSutta(panel) : null,
    count: match?.markets.length ?? 0,
    hit: match?.markets.includes(market) ?? false,
  }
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
