import { buildCombinedAnalysis, priorHistory } from "./combined-prediction"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { ridgeTail, usesRidge } from "./sp-tail"
import type { PanelRecord } from "./db"
import { indiaNoon } from "./india-time"
import type { MarketSide } from "./market-schedule"
import { analyzeMarket } from "./predictor/analyze"
import { ALL_PANELS } from "./predictor/panel-utils"
import { top30Dp } from "./repeated-dp"

// Fixed choices from backtest_reports/2026-12-25/bot-panels.md.
// SP and DP have independent routes. Unlisted combinations keep V2.
const v1Routes: Readonly<Record<string, readonly string[]>> = {
  Sridevi: ["closeSP", "closeDP"],
  "Time Bazar": ["openDP"],
  "Rajdhani Day": ["closeSP"],
  Kalyan: ["openSP"],
  "Sridevi Night": ["openSP", "closeSP", "closeDP"],
  "Kalyan Night": ["closeDP"],
  "Milan Night": ["openSP", "closeSP"],
  "Rajdhani Night": ["openDP"],
  "Main Bazar": ["openSP", "closeDP"],
}

export function scheduledModel(market: string, side: MarketSide, kind: "SP" | "DP"): "V1" | "V2" {
  return v1Routes[market]?.includes(side + kind) ? "V1" : "V2"
}

type Forecast = { market: string; date: string; side: MarketSide; dp: string[]; panels: string[] }
type Pool = Record<string, PanelRecord[]>
const legalPanels = new Set(ALL_PANELS)

function nativeTop30(picks: readonly { panel: string }[] | undefined, digits: number) {
  const panels = picks?.map(pick => pick.panel) ?? []
  if (panels.length !== 30 || new Set(panels).size !== 30 ||
      panels.some(panel => !legalPanels.has(panel) || new Set(panel).size !== digits)) {
    throw new Error("Invalid V1 panel list")
  }
  return panels
}

export function v1PanelLists(row: Pick<Forecast, "market" | "date" | "side">, pool: Pool,
  knownOpenPanel: string | null, { sp, dp }: { sp?: boolean; dp?: boolean }) {
  const { market, date, side } = row
  // Never use the target day's result or a peer market's future rows for V1.
  const prior = Object.fromEntries(Object.entries(pool).map(([name, rows]) => [name, priorHistory(rows, date)]))
  const v1 = analyzeMarket(market, prior[market], prior, indiaNoon(date), { knownOpenPanel })
  if (!v1 || v1.declaredOpenPanel !== knownOpenPanel) throw new Error("V1 forecast unavailable for " + market)
  const singles = sp ? nativeTop30(v1.spPanelPicks?.[side], 3) : []
  const doubles = dp ? nativeTop30(side === "open" ? v1.openDpPicks : v1.closeDpPicks, 2) : []
  return { singles, doubles }
}

function routedPanels<T extends Forecast>(row: T, pool: Pool, knownOpenPanel: string | null, includeSp: boolean): T {
  const { market, side } = row
  const sp = includeSp && scheduledModel(market, side, "SP") === "V1"
  const dp = scheduledModel(market, side, "DP") === "V1"
  const ridge = includeSp && usesRidge(market, row.date)
  if (!sp && !dp && !ridge) return row
  const { singles, doubles } = v1PanelLists(row, pool, knownOpenPanel, { sp: sp || ridge, dp })
  let prefix = sp ? singles : []
  if (ridge) {
    const v2 = row.panels.filter(p => new Set(p).size === 3)
    const first = sp ? singles : v2.slice(0, 30)
    const prior = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, priorHistory(pool[name], row.date)]))
    const tail = ridgeTail({ market, date: row.date, side, open: knownOpenPanel, first, v1: singles, v2 }, prior)
    prefix = [...first, ...tail]
  }
  // The consumer takes 20 preferred DP, then fills from the ranking. Prefix all
  // 30 native DP so positions 21–30 also come from V1 when it is selected.
  return { ...row, dp: dp ? doubles.slice(0, 20) : row.dp,
    panels: [...new Set([...prefix, ...doubles, ...row.panels])] }
}

/** Full ranking used by the scheduled bot. Does not send or place anything. */
export function scheduledPanels<T extends Forecast>(row: T, pool: Pool, knownOpenPanel: string | null) {
  return routedPanels(row, pool, knownOpenPanel, true)
}

// The app's additional 30 SP exclude its Top 10. Rebuild the scheduled ticket
// separately using the same chart pool and V2 options as gameForecast.
export function scheduledPreview(market: string, date: string, histories: Pool, open: string | null) {
  if (!POOLED_ANALYSIS_MARKETS.includes(market) || market.startsWith("Madhur ") ||
      POOLED_ANALYSIS_MARKETS.some(name => !histories[name]?.length)) return
  const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, histories[name]]))
  const side = open ? "close" : "open"
  const prior = priorHistory(pool[market], date)
  const result = buildCombinedAnalysis(market, prior, pool, indiaNoon(date), null, open,
    { includeLegacyPanelShortlists: false, includePanelProbabilities: false })
  if (result.status !== "ready" || result.targetDate !== date || result.prediction.declaredOpenPanel !== open) return
  const picks = result[side]
  const row = scheduledPanels({ market, date, side, dp: picks.dpPicks.map(p => p.panel),
    panels: picks.rankedPanels.map(p => p.panel) }, pool, open)
  const sp = row.panels.filter(p => new Set(p).size === 3)
  return { date, side, first: sp.slice(0, 30), second: sp.slice(30, 60), dp: top30Dp(row.dp, row.panels),
    ridge: usesRidge(market, date) }
}

/** The same DP block, without constructing an unused V1 SP block. */
export function scheduledDpBlock(row: Forecast, pool: Pool, knownOpenPanel: string | null) {
  const { dp, panels } = routedPanels(row, pool, knownOpenPanel, false)
  return { model: scheduledModel(row.market, row.side, "DP"), picks: top30Dp(dp, panels) }
}
