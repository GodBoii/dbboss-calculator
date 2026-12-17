import { runMarketBacktest, type BacktestReport } from "./backtest"
import { buildSuttaAccuracyReport, type SuttaAccuracyReport } from "./sutta-accuracy"
import { reportSlot } from "./analysis-report-cache"
import type { PanelRecord } from "./db"

export interface MetricsRequest { market: string; records: PanelRecord[]; allMarkets: Record<string,PanelRecord[]>; copyCount: number }
export type MetricsResponse = {kind:"ready"; backtest:BacktestReport|null; accuracy:SuttaAccuracyReport|null} | {kind:"error";message:string}
self.onmessage = async (event: MessageEvent<MetricsRequest>) => {
  const {market,records,allMarkets,copyCount} = event.data
  try {
    const slot = await reportSlot(event.data, "v1")
    if (slot?.report) {
      self.postMessage(slot.report)
      return
    }
    const backtest = runMarketBacktest(market,records,allMarkets,{days:30})
    const accuracy = buildSuttaAccuracyReport(market,records,allMarkets,copyCount)
    const report = { kind: "ready", backtest, accuracy } satisfies MetricsResponse
    await slot?.save(report)
    self.postMessage(report)
  } catch (error) {
    self.postMessage({kind:"error",message:error instanceof Error ? error.message : "Historical metrics could not finish."} satisfies MetricsResponse)
  }
}
