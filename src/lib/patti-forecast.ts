import { loadAnalysisHistory } from "./analysis-history"
import { readAvoidTwoDigits } from "./avoid-two-dp-patte"
import type { CombinedRequest, CombinedResponse } from "./combined-analysis.worker"
import { getRecordISODate } from "./db"
import { indiaISODate } from "./india-time"
import { analysisMarketDate, nextExpectedMarketDate } from "./market-history-freshness"
import { RESULT_CHECK_TIMINGS, type MarketSide } from "./market-schedule"
import { calculateSutta, canonicalPanel } from "./predictor/panel-utils"
import { IMPROVED_SUTTA_COUNT, suttaRanking } from "./sutta-model/top5"

export function hasPattiDrawClosed(closesAt: number) {
  return Date.now() >= closesAt
}

export async function loadPattiForecast(market: string, side: MarketSide, signal: AbortSignal) {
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
      reject(new Error("The Top-5 analysis timed out. Try again."))
    }, 30_000)
    signal.addEventListener("abort", abort, { once: true })
    worker.onmessage = (event: MessageEvent<CombinedResponse>) => {
      finish()
      const result = event.data
      if (result.kind === "live") resolve(result.analysis)
      else reject(new Error(result.kind === "error" ? result.message : "Top-5 analysis returned no ranking."))
    }
    worker.onerror = () => {
      finish()
      reject(new Error("Top-5 analysis could not finish. Try again."))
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
  if (analysis.targetDate !== target) throw new Error("The draw changed while analysis was running. Refresh the ranking.")
  if (knownOpenPanel && analysis.knownOpenSutta !== calculateSutta(knownOpenPanel)) {
    throw new Error("Jodi-adjusted Close analysis did not use the published Open panel. Refresh the ranking.")
  }

  const digits = suttaRanking(analysis[side], IMPROVED_SUTTA_COUNT).slice(0, IMPROVED_SUTTA_COUNT).map(pick => pick.sutta)
  if (new Set(digits).size !== IMPROVED_SUTTA_COUNT || digits.some(digit => !Number.isInteger(digit) || digit < 0 || digit > 9)) {
    throw new Error("Top-5 analysis returned an incomplete ranking. Try again.")
  }
  const avoidDigits = readAvoidTwoDigits(analysis[side].absentDigits)
  return { kind: "ready" as const, date: target, digits, avoidDigits, knownOpenPanel, closesAt: publicationTime(target) }
}
