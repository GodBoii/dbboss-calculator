import { buildCombinedAnalysis, type CombinedAnalysis } from "./combined-prediction"
import { buildCombinedSuttaAccuracy, type CombinedSuttaAccuracy } from "./combined-accuracy"
import { runMarketBacktest, type BacktestReport } from "./backtest"
import { getRecordISODate, type PanelRecord } from "./db"
import { bestAppearanceDigit, predictAdaptiveOpenDigit } from "./one-digit-open"
import { toIstIsoDate } from "./sutta-model/v2-recency"
import { IMPROVED_SUTTA_COUNT } from "./sutta-model/top5"

export interface CombinedRequest {
  market: string
  records: PanelRecord[]
  allMarkets: Record<string, PanelRecord[]>
  analysisDateISO: string
  knownOpenSutta: number | null
  knownOpenPanel: string | null
  copyCount: number
  digitOnly?: boolean
}

export type CombinedResponse = { kind: "live"; analysis: CombinedAnalysis }
  | { kind: "digits"; picks: { open: number; close: number } }
  | { kind: "metrics"; backtest: BacktestReport | null; accuracy: CombinedSuttaAccuracy | null }
  | { kind: "error"; message: string }

self.onmessage = (event: MessageEvent<CombinedRequest>) => {
  const request = event.data
  try {
    const live = buildCombinedAnalysis(request.market, request.records, request.allMarkets,
      new Date(request.analysisDateISO), request.knownOpenSutta, request.knownOpenPanel, {
        includeDigitProbabilities: request.digitOnly, useMarketCalendar: true,
        suttaCount: request.digitOnly ? undefined : IMPROVED_SUTTA_COUNT,
      })
    if (!request.digitOnly) self.postMessage({ kind: "live", analysis: live } satisfies CombinedResponse)
    if (live.status !== "ready") {
      if (request.digitOnly) self.postMessage({ kind: "error", message: live.reason } satisfies CombinedResponse)
      return
    }
    if (request.digitOnly) {
      const histories = { ...request.allMarkets, [request.market]: request.records }
      function replay(market: string, target: string) {
        const prior = (histories[market] ?? []).filter(row => {
          const date = getRecordISODate(row)
          return date !== null && date < target
        })
        return buildCombinedAnalysis(market, prior, histories, new Date(target + "T12:00:00+05:30"), null, null,
          { panelPolicy: "baseline", includeDigitProbabilities: true })
      }
      const beforeOpen = live.knownOpenSutta === null ? live : replay(request.market, live.targetDate)
      if (beforeOpen.status === "ready" && beforeOpen.open.appearanceProbabilities && beforeOpen.close.appearanceProbabilities) {
        const close = bestAppearanceDigit(beforeOpen.close.appearanceProbabilities)
        const open = predictAdaptiveOpenDigit(request.market, live.targetDate, beforeOpen.open.appearanceProbabilities, histories,
          (market, date) => {
            const forecast = replay(market, date)
            return forecast.status === "ready" ? forecast.open.appearanceProbabilities ?? null : null
          })
        self.postMessage({ kind: "digits", picks: { open, close } } satisfies CombinedResponse)
      } else {
        self.postMessage({ kind: "error", message: "One-digit picks are unavailable for this date." } satisfies CombinedResponse)
      }
      return
    }
    const knownCache = new Map<string, CombinedAnalysis>()
    const backtest = runMarketBacktest(request.market, request.records, request.allMarkets, {
      days: 30, minTrainingRecords: 180,
      predictor: (market, records, all, date, options) => {
        const panel = options?.knownOpenPanel ?? null
        const combined = buildCombinedAnalysis(market, records, all, date, null, panel, { suttaCount: request.copyCount })
        const target = toIstIsoDate(date ?? new Date())
        knownCache.set(target, combined)
        return combined.status === "ready" ? combined.prediction : null
      },
      adjustJodi: (analysis, prediction) => ({ ...analysis, adjustedClosePicks: prediction.closePicks, adjustedClosePanelPicks: prediction.closePanelPicks, adjustedCloseDpPicks: prediction.closeDpPicks, adjustedCloseDpDigitFocus: prediction.closeDpDigitFocus, kindPrediction: prediction.closeKindPrediction }),
    })
    const adjustedOpenInput = live.knownOpenSutta !== null && live.prediction.declaredOpenPanel === null
      ? "sutta" : "panel"
    const accuracy = buildCombinedSuttaAccuracy(
      request.market, request.records, request.allMarkets, request.copyCount, knownCache, adjustedOpenInput,
    )
    self.postMessage({ kind: "metrics", backtest, accuracy } satisfies CombinedResponse)
  } catch (error) {
    self.postMessage({ kind: "error", message: error instanceof Error ? error.message : "V2 analysis could not finish." } satisfies CombinedResponse)
  }
}
