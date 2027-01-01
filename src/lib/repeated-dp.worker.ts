import { buildCombinedAnalysis } from "./combined-prediction"
import { getRecordISODate, type PanelRecord } from "./db"
import { indiaISODate, indiaNoon } from "./india-time"
import { nextExpectedMarketDate } from "./market-history-freshness"
import { coversHistoricalWindow } from "./prediction-contract"
import { repeatedDp, top30Dp } from "./repeated-dp"
import { scheduledDpBlock, v1PanelLists } from "./scheduled-panels"

export type BatchRequest = {
  model?: "V1" | "V2"
  side: "open" | "close"
  opens: Record<string, string>
  date: string
  markets: readonly string[]
  histories: Record<string, PanelRecord[]>
}
export type BatchResult = { rows: ReturnType<typeof repeatedDp>; lists: Record<string, string[]>; shortHistory: boolean; models: Record<string, "V1" | "V2"> }
  | { unavailable: string } | { error: string }

self.onmessage = ({ data: { date, markets, histories, side, opens, model } }: MessageEvent<BatchRequest>) => {
  try {
    const lists: Record<string, string[]> = {}
    const models: Record<string, "V1" | "V2"> = {}
    const replay = date < indiaISODate()
    const shortHistory = replay && Object.values(histories).some(rows =>
      !rows.length || !coversHistoricalWindow(getRecordISODate(rows[0]), date))
    for (const market of markets) {
      if (nextExpectedMarketDate(histories[market], date) !== date) {
        self.postMessage({ unavailable: market + " has no scheduled Open on this date. Choose another date." } satisfies BatchResult)
        return
      }
      // Only the declared Open may enter the target day's Close forecast.
      const knownOpen = side === "close" ? opens[market] : null
      if (side === "close" && !knownOpen) throw new Error("Missing Open for " + market)
      if (model === "V1") {
        lists[market] = v1PanelLists({ market, date, side }, histories, knownOpen, { dp: true }).doubles
        models[market] = model
        continue
      }
      const prior = histories[market].filter(row => (getRecordISODate(row) ?? "") < date)
      const result = buildCombinedAnalysis(market, prior, histories, indiaNoon(date), null, knownOpen)
      if (result.status !== "ready") {
        if (!replay) throw new Error(market + " · " + result.reason)
        self.postMessage({ unavailable: market + " · " + result.reason + " Try a more recent date." } satisfies BatchResult)
        return
      }
      if (result.targetDate !== date || result.prediction.declaredOpenPanel !== knownOpen) {
        throw new Error("Forecast inputs do not match " + market)
      }
      const dp = result[side].dpPicks.map(p => p.panel)
      const panels = result[side].rankedPanels.map(p => p.panel)
      const block = model === "V2" ? { model, picks: top30Dp(dp, panels) }
        : scheduledDpBlock({ market, date, side, dp, panels }, histories, knownOpen)
      lists[market] = block.picks
      models[market] = block.model
    }
    self.postMessage({ rows: repeatedDp(lists), lists, shortHistory, models } satisfies BatchResult)
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "DP rankings unavailable." } satisfies BatchResult)
  }
}
