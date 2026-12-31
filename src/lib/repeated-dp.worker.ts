import { buildCombinedAnalysis } from "./combined-prediction"
import { getRecordISODate, type PanelRecord } from "./db"
import { indiaISODate, indiaNoon } from "./india-time"
import { nextExpectedMarketDate } from "./market-history-freshness"
import { coversHistoricalWindow } from "./prediction-contract"
import { repeatedDp, top30Dp } from "./repeated-dp"

export type BatchRequest = { date: string; markets: readonly string[]; histories: Record<string, PanelRecord[]> }
export type BatchResult = { rows: ReturnType<typeof repeatedDp>; shortHistory: boolean }
  | { unavailable: string } | { error: string }

self.onmessage = ({ data: { date, markets, histories } }: MessageEvent<BatchRequest>) => {
  try {
    const lists: Record<string, string[]> = {}
    const replay = date < indiaISODate()
    const shortHistory = replay && Object.values(histories).some(rows =>
      !rows.length || !coversHistoricalWindow(getRecordISODate(rows[0]), date))
    for (const market of markets) {
      if (nextExpectedMarketDate(histories[market], date) !== date) {
        self.postMessage({ unavailable: market + " has no scheduled Open on this date. Choose another date." } satisfies BatchResult)
        return
      }
      // Replay the same pre-Open forecast even after a result has arrived.
      const prior = histories[market].filter(row => (getRecordISODate(row) ?? "") < date)
      const result = buildCombinedAnalysis(market, prior, histories, indiaNoon(date))
      if (result.status !== "ready") {
        if (!replay) throw new Error(market + " · " + result.reason)
        self.postMessage({ unavailable: market + " · " + result.reason + " Try a more recent date." } satisfies BatchResult)
        return
      }
      if (result.targetDate !== date) throw new Error("Open date mismatch for " + market)
      lists[market] = top30Dp(result.open.dpPicks.map(p => p.panel), result.open.rankedPanels.map(p => p.panel))
    }
    self.postMessage({ rows: repeatedDp(lists), shortHistory } satisfies BatchResult)
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Open rankings unavailable." } satisfies BatchResult)
  }
}
