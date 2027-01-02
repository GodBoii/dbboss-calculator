import { buildCombinedAnalysis, type CombinedAnalysis } from "./combined-prediction"
import { buildCombinedSuttaAccuracy, type CombinedSuttaAccuracy } from "./combined-accuracy"
import { runMarketBacktest, type BacktestReport } from "./backtest"
import { getRecordISODate, type PanelRecord } from "./db"
import { bestAppearanceDigit, predictAdaptiveOpenDigit } from "./one-digit-open"
import { predictPanelOpenDigit } from "./one-digit-open-panel"
import { toIstIsoDate } from "./sutta-model/v2-recency"
import { IMPROVED_SUTTA_COUNT } from "./sutta-model/top5"
import { selectOneShot } from "./one-shot"
import { reportSlot } from "./analysis-report-cache"
import { scheduledPreview } from "./scheduled-panels"

export interface CombinedRequest {
  market: string
  records: PanelRecord[]
  allMarkets: Record<string, PanelRecord[]>
  analysisDateISO: string
  useMarketCalendar?: boolean
  knownOpenSutta: number | null
  knownOpenPanel: string | null
  replayOpenPanel?: string | null
  copyCount: number
  digitOnly?: boolean
  forecastOnly?: boolean
  game?: { side: "open" | "close"; oneShot: boolean }
  metricsOnly?: "panel" | "sutta"
}

export type CombinedResponse = { kind: "live"; analysis: CombinedAnalysis; replayAfterOpen: CombinedAnalysis | null }
  | { kind: "game"; targetDate: string; declaredOpenPanel: string | null; topFive: number[];
      absentDigits: number[]; oneShot: ReturnType<typeof selectOneShot> | null }
  | { kind: "digits"; picks: { open: number; close: number } }
  | { kind: "metrics"; backtest: BacktestReport | null; accuracy: CombinedSuttaAccuracy | null }
  | { kind: "error"; message: string }

type Metrics = Extract<CombinedResponse, { kind: "metrics" }>

function publishLive(request: CombinedRequest): "panel" | "sutta" | null {
  const date = new Date(request.analysisDateISO)
  const options = {
    includeDigitProbabilities: request.digitOnly, includePanelTypeForecast: !request.digitOnly,
    useMarketCalendar: request.useMarketCalendar ?? true,
    suttaCount: request.digitOnly ? undefined : IMPROVED_SUTTA_COUNT,
  }
  const live = buildCombinedAnalysis(request.market, request.records, request.allMarkets,
    date, request.knownOpenSutta, request.knownOpenPanel, options)
  if (request.game) {
    if (live.status !== "ready") throw new Error(live.reason)
    const side = live[request.game.side]
    self.postMessage({
      kind: "game", targetDate: live.targetDate, declaredOpenPanel: live.prediction.declaredOpenPanel,
      topFive: side.topFiveSuttas?.slice(0, IMPROVED_SUTTA_COUNT).map(pick => pick.sutta) ?? [],
      absentDigits: side.absentDigits, oneShot: request.game.oneShot ? selectOneShot(side) : null,
    } satisfies CombinedResponse)
    return null
  }
  if (!request.digitOnly) {
    const replayAfterOpen = live.status === "ready" && request.replayOpenPanel
      ? buildCombinedAnalysis(request.market, request.records, request.allMarkets, date, null, request.replayOpenPanel, options)
      : null
    const histories = { ...request.allMarkets, [request.market]: request.records }
    for (const result of [live, replayAfterOpen]) {
      if (result?.status !== "ready") continue
      const declared = result.prediction.declaredOpenPanel
      try {
        result.prediction.scheduledGame = {
          open: result === live ? scheduledPreview(request.market, result.targetDate, histories, null) : undefined,
          close: declared ? scheduledPreview(request.market, result.targetDate, histories, declared) : undefined,
        }
      } catch (error) {
        console.warn("Scheduled ticket unavailable", request.market, result.targetDate, error)
      }
    }
    self.postMessage({ kind: "live", analysis: live, replayAfterOpen } satisfies CombinedResponse)
  }
  if (live.status !== "ready") {
    if (request.digitOnly) self.postMessage({ kind: "error", message: live.reason } satisfies CombinedResponse)
    return null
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
      const open = predictPanelOpenDigit(request.market, live.targetDate, histories, beforeOpen.open.appearanceProbabilities)
        ?? predictAdaptiveOpenDigit(request.market, live.targetDate, beforeOpen.open.appearanceProbabilities, histories,
        (market, date) => {
          const forecast = replay(market, date)
          return forecast.status === "ready" ? forecast.open.appearanceProbabilities ?? null : null
        })
      self.postMessage({ kind: "digits", picks: { open, close } } satisfies CombinedResponse)
    } else {
      self.postMessage({ kind: "error", message: "One-digit picks are unavailable for this date." } satisfies CombinedResponse)
    }
    return null
  }
  return live.knownOpenSutta !== null && live.prediction.declaredOpenPanel === null ? "sutta" : "panel"
}

self.onmessage = async (event: MessageEvent<CombinedRequest>) => {
  const request = event.data
  try {
    const adjustedOpenInput = request.metricsOnly ?? publishLive(request)
    if (request.forecastOnly || !adjustedOpenInput) return
    const slot = await reportSlot(request, adjustedOpenInput)
    if (slot?.report) {
      self.postMessage(slot.report)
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
      jodiFromPrediction: prediction => ({
        adjustedClosePicks: prediction.closePicks,
        adjustedClosePanelPicks: prediction.closePanelPicks,
        kindPrediction: prediction.closeKindPrediction,
      }),
    })
    const accuracy = buildCombinedSuttaAccuracy(
      request.market, request.records, request.allMarkets, request.copyCount, knownCache, adjustedOpenInput,
    )
    const report: Metrics = { kind: "metrics", backtest, accuracy }
    await slot?.save(report)
    self.postMessage(report)
  } catch (error) {
    self.postMessage({ kind: "error", message: error instanceof Error ? error.message : "V2 analysis could not finish." } satisfies CombinedResponse)
  }
}
