import { buildCombinedAnalysis } from "./combined-prediction"
import { getRecordISODate, type PanelRecord } from "./db"
import { indiaISODate, indiaNoon } from "./india-time"
import { nextExpectedMarketDate } from "./market-history-freshness"
import { coversHistoricalWindow } from "./prediction-contract"
import { repeatedDp } from "./repeated-dp"
import { scheduledDpBlock } from "./scheduled-panels"

export type BatchRequest = { side: "open" | "close"; opens: Record<string, string>; date: string; markets: readonly string[]; histories: Record<string, PanelRecord[]> }
export type BatchResult = { rows: ReturnType<typeof repeatedDp>; shortHistory: boolean; models: Record<string, "V1" | "V2"> }
  | { unavailable: string } | { error: string }

self.onmessage = ({ data: { date, markets, histories, side, opens } }: MessageEvent<BatchRequest>) => {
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
      const block = scheduledDpBlock({ market, date, side,
        dp: result[side].dpPicks.map(p => p.panel), panels: result[side].rankedPanels.map(p => p.panel),
      }, histories, knownOpen)
      lists[market] = block.picks
      models[market] = block.model
    }
    self.postMessage({ rows: repeatedDp(lists), shortHistory, models } satisfies BatchResult)
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "DP rankings unavailable." } satisfies BatchResult)
  }
}
