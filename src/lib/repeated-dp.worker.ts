import { buildCombinedAnalysis } from "./combined-prediction"
import { getRecordISODate, type PanelRecord } from "./db"
import { indiaNoon } from "./india-time"
import { nextExpectedMarketDate } from "./market-history-freshness"
import { repeatedDp, top30Dp } from "./repeated-dp"

export type BatchRequest = { date: string; markets: readonly string[]; histories: Record<string, PanelRecord[]> }
export type BatchResult = { rows: ReturnType<typeof repeatedDp> } | { error: string }

self.onmessage = ({ data: { date, markets, histories } }: MessageEvent<BatchRequest>) => {
  try {
    const lists: Record<string, string[]> = {}
    for (const market of markets) {
      if (nextExpectedMarketDate(histories[market], date) !== date) {
        throw new Error(market + " has no scheduled Open today.")
      }
      // Replay the same pre-Open forecast even after a result has arrived.
      const prior = histories[market].filter(row => (getRecordISODate(row) ?? "") < date)
      const result = buildCombinedAnalysis(market, prior, histories, indiaNoon(date))
      if (result.status !== "ready") throw new Error(market + " · " + result.reason)
      if (result.targetDate !== date) throw new Error("Open date mismatch for " + market)
      lists[market] = top30Dp(result.open.dpPicks.map(p => p.panel), result.open.rankedPanels.map(p => p.panel))
    }
    self.postMessage({ rows: repeatedDp(lists) } satisfies BatchResult)
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Open rankings unavailable." } satisfies BatchResult)
  }
}
