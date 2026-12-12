import { loadAnalysisHistory } from "./analysis-history"
import { readAvoidTwoDigits } from "./avoid-two-dp-patte"
import type { CombinedRequest, CombinedResponse } from "./combined-analysis.worker"
import { getRecordISODate } from "./db"
import { indiaISODate } from "./india-time"
import { analysisMarketDate, nextExpectedMarketDate } from "./market-history-freshness"
import { RESULT_CHECK_TIMINGS, type MarketSide } from "./market-schedule"
import { canonicalPanel } from "./predictor/panel-utils"
import { IMPROVED_SUTTA_COUNT, suttaRanking } from "./sutta-model/top5"

export function hasPattiDrawClosed(closesAt: number) {
  return Date.now() >= closesAt
}

export async function loadPattiForecast(market: string, side: MarketSide, selection: "top-five" | "avoid-two", signal: AbortSignal) {
  const analysisName = selection === "avoid-two" ? "Avoid-digit analysis" : "Top-5 analysis"
  const refreshLabel = selection === "avoid-two" ? "analysis" : "ranking"
  const { histories, availability } = await loadAnalysisHistory(false, signal, market)
  signal.throwIfAborted()
  const asOf = new Date()
  const records = histories[market]
  const timing = RESULT_CHECK_TIMINGS[market]
  const today = side === "close" ? analysisMarketDate(market, asOf, records) : indiaISODate(asOf)
  const publicationTime = (date: string) =>
    Date.parse(`${date}T00:00:00+05:30`) + (side === "open" ? timing.openMinutes : timing.closeMinutes) * 60_000
  const todayRecord = records.findLast(row => getRecordISODate(row) === today)
  const todayPanel = side === "open" ? todayRecord?.openPanel : todayRecord?.closePanel
  const reported = availability.some(result => result.market === market && result.date === today &&
    (result[side] === "Confirmed" || result[side] === "Awaiting chart"))
  const target = nextExpectedMarketDate(records, today, Boolean(todayPanel) || reported || asOf.getTime() >= publicationTime(today))
  const targetRecord = records.findLast(row => getRecordISODate(row) === target)
  const knownOpenPanel = side === "close" ? canonicalPanel(targetRecord?.openPanel ?? null) : null
  if (side === "close" && !knownOpenPanel) {
    return { kind: "waiting" as const, date: target }
  }

  const analysis = await new Promise<Extract<CombinedResponse, { kind: "live" }>["analysis"]>((resolve, reject) => {
    const worker = new Worker(new URL("./combined-analysis.worker.ts", import.meta.url))
    function finish() {
      worker.terminate()
      signal.removeEventListener("abort", abort)
      clearTimeout(timeout)
    }
    function abort() {
      finish()
      reject(signal.reason)
    }
    const timeout = setTimeout(() => {
      finish()
      reject(new Error(`${analysisName} timed out. Try again.`))
    }, 30_000)
    signal.addEventListener("abort", abort, { once: true })
    worker.onmessage = (event: MessageEvent<CombinedResponse>) => {
      finish()
      const result = event.data
      if (result.kind === "live") resolve(result.analysis)
      else reject(new Error(result.kind === "error" ? result.message : `${analysisName} returned no picks.`))
    }
    worker.onerror = () => {
      finish()
      reject(new Error(`${analysisName} could not finish. Try again.`))
    }
    try {
      worker.postMessage({
        market, records, allMarkets: histories, analysisDateISO: `${target}T12:00:00+05:30`,
        knownOpenSutta: null, knownOpenPanel, useMarketCalendar: false,
        copyCount: IMPROVED_SUTTA_COUNT, forecastOnly: true,
      } satisfies CombinedRequest)
    } catch (error) {
      finish()
      reject(error)
    }
  })
  if (analysis.status === "unavailable") throw new Error(analysis.reason)
  if (analysis.targetDate !== target) throw new Error(`The draw changed while analysis was running. Refresh the ${refreshLabel}.`)
  if (knownOpenPanel && analysis.prediction.declaredOpenPanel !== knownOpenPanel) {
    throw new Error(`Jodi-adjusted Close analysis did not use the published Open panel. Refresh the ${refreshLabel}.`)
  }

  const draw = { kind: "ready" as const, date: target, knownOpenPanel, closesAt: publicationTime(target) }
  const topFive = suttaRanking(analysis[side], IMPROVED_SUTTA_COUNT).slice(0, IMPROVED_SUTTA_COUNT).map(pick => pick.sutta)
  const validTopFive = new Set(topFive).size === IMPROVED_SUTTA_COUNT &&
    topFive.every(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9)
  if (selection === "avoid-two") {
    const avoidDigits = readAvoidTwoDigits(analysis[side].absentDigits)
    if (!avoidDigits) throw new Error("The two predicted avoid digits are unavailable. Try again.")
    return { ...draw, selection, avoidDigits, topFive: validTopFive ? topFive : null }
  }
  if (!validTopFive) throw new Error("Top-5 analysis returned an incomplete ranking. Try again.")
  return { ...draw, selection, topFive }
}
