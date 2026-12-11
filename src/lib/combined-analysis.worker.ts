import { buildCombinedAnalysis, type CombinedAnalysis } from "./combined-prediction"
import { buildCombinedSuttaAccuracy, type CombinedSuttaAccuracy } from "./combined-accuracy"
import { runMarketBacktest, type BacktestReport } from "./backtest"
import { getRecordISODate, type PanelRecord } from "./db"
import { bestAppearanceDigit, predictAdaptiveOpenDigit } from "./one-digit-open"
import { predictPanelOpenDigit } from "./one-digit-open-panel"
import { toIstIsoDate } from "./sutta-model/v2-recency"
import { IMPROVED_SUTTA_COUNT } from "./sutta-model/top5"
import { APP_VERSION } from "./app-version"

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
  metricsOnly?: "panel" | "sutta"
}

export type CombinedResponse = { kind: "live"; analysis: CombinedAnalysis; replayAfterOpen: CombinedAnalysis | null }
  | { kind: "digits"; picks: { open: number; close: number } }
  | { kind: "metrics"; backtest: BacktestReport | null; accuracy: CombinedSuttaAccuracy | null }
  | { kind: "error"; message: string }

type Metrics = Extract<CombinedResponse, { kind: "metrics" }>
declare const __webpack_hash__: string

// One slot per visible report. New history replaces the previous entry.
async function reportSlot(request: CombinedRequest, mode: "panel" | "sutta") {
  try {
    if (!globalThis.caches || !globalThis.crypto?.subtle) return null
    const url = new URL("/_local/v2-report", self.location.origin)
    url.search = new URLSearchParams({ market: request.market, count: String(request.copyCount), mode }).toString()
    const bytes = new TextEncoder().encode(JSON.stringify([
      APP_VERSION, typeof __webpack_hash__ === "string" ? __webpack_hash__ : self.location.href,
      request.records, request.allMarkets,
    ]))
    const hash = await crypto.subtle.digest("SHA-256", bytes)
    const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")
    const cache = await caches.open("dbboss-v2-reports")
    const saved = await cache.match(url)
    const report: Metrics | null = saved?.headers.get("x-input-sha256") === fingerprint ? await saved.json() : null
    return { cache, url, fingerprint, report }
  } catch {
    return null // Private browsing or an evicted cache must still support replay.
  }
}

function publishLive(request: CombinedRequest): "panel" | "sutta" | null {
  const date = new Date(request.analysisDateISO)
  const options = {
    includeDigitProbabilities: request.digitOnly, includePanelTypeForecast: !request.digitOnly,
    useMarketCalendar: request.useMarketCalendar ?? true,
    suttaCount: request.digitOnly ? undefined : IMPROVED_SUTTA_COUNT,
  }
  const live = buildCombinedAnalysis(request.market, request.records, request.allMarkets,
    date, request.knownOpenSutta, request.knownOpenPanel, options)
  if (!request.digitOnly) {
    const replayAfterOpen = live.status === "ready" && request.replayOpenPanel
      ? buildCombinedAnalysis(request.market, request.records, request.allMarkets, date, null, request.replayOpenPanel, options)
      : null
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
    if (slot?.report?.kind === "metrics") {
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
    if (slot) {
      await slot.cache.put(slot.url, new Response(JSON.stringify(report), {
        headers: { "Content-Type": "application/json", "x-input-sha256": slot.fingerprint },
      })).catch(() => {})
    }
    self.postMessage(report)
  } catch (error) {
    self.postMessage({ kind: "error", message: error instanceof Error ? error.message : "V2 analysis could not finish." } satisfies CombinedResponse)
  }
}
