import { getRecordISODate, type PanelRecord } from "./db"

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

export function replayOpens(
  date: string, markets: readonly string[], histories: Record<string, PanelRecord[]>,
  rows: ReturnType<typeof repeatedDp> | null,
) {
  return markets.map(market => {
    const draw = histories[market].find(row => getRecordISODate(row) === date)
    const panel = draw?.openPanel || null
    const match = rows?.find(row => row.panel === panel)
    return {
      market, panel, digit: panel && draw ? draw.openSutta : null,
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
