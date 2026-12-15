import { selectOneShot } from "./one-shot"
import { loadAnalysisHistory } from "./analysis-history"
import { readDigitPair } from "./avoid-two-dp-patte"
import type { CombinedRequest, CombinedResponse } from "./combined-analysis.worker"
import { getRecordISODate } from "./db"
import { indiaISODate } from "./india-time"
import { analysisMarketDate, nextExpectedMarketDate } from "./market-history-freshness"
import { RESULT_CHECK_TIMINGS, type MarketSide } from "./market-schedule"
import { calculateSutta, canonicalPanel } from "./predictor/panel-utils"
import { IMPROVED_SUTTA_COUNT } from "./sutta-model/top5"

async function readLiveDraw(market: string, signal: AbortSignal) {
  try {
    const response = await fetch("/api/live-results", {
      cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    })
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (!body || typeof body !== "object" || !("results" in body) || !Array.isArray(body.results)) return null
    const id = market.toLowerCase().replaceAll(" ", "-")
    const rows: unknown[] = body.results.filter(row => row?.market_id === id)
    if (rows.length !== 1) return null
    const row = rows[0]
    if (!row || typeof row !== "object" || !("result_date" in row) || typeof row.result_date !== "string"
      || !("open_panel" in row) || typeof row.open_panel !== "string" || canonicalPanel(row.open_panel) !== row.open_panel
      || !("open_digit" in row) || calculateSutta(row.open_panel) !== row.open_digit
      || !("status" in row) || (row.status !== "open" && row.status !== "closed" && row.status !== "corrected")
      || !("close_panel" in row)) return null
    return { date: row.result_date, open: row.open_panel, closed: row.status === "closed" || row.close_panel !== null }
  } catch {
    signal.throwIfAborted()
    // Chart and board results remain usable when the live service is offline.
    return null
  }
}

export function hasPattiDrawClosed(closesAt: number) {
  return Date.now() >= closesAt
}

export async function loadPattiForecast(market: string, side: MarketSide, selection: "top-five" | "avoid-two" | "one-shot", signal: AbortSignal) {
  const analysisName = "V2 analysis"
  const refreshLabel = selection === "avoid-two" ? "analysis" : "ranking"
  const [{ histories, selectedDeclaration }, live] = await Promise.all([
    loadAnalysisHistory(false, signal, market), readLiveDraw(market, signal),
  ])
  signal.throwIfAborted()
  const asOf = new Date()
  const records = histories[market]
  const timing = RESULT_CHECK_TIMINGS[market]
  const board = selectedDeclaration?.kind === "reported" ? selectedDeclaration : null
  let today = side === "close" ? analysisMarketDate(market, asOf, records) : indiaISODate(asOf)
  const publicationTime = (date: string) =>
    Date.parse(`${date}T00:00:00+05:30`) + (side === "open" ? timing.openMinutes : timing.closeMinutes) * 60_000
  // A night draw can still be active after midnight even if the chart has no row yet.
  if (side === "close" && timing.closeMinutes > 1440) {
    const previous = indiaISODate(new Date(asOf.getTime() - 86_400_000))
    if (asOf.getTime() < publicationTime(previous) && (live?.date === previous || board?.date === previous)) today = previous
  }
  const todayRecord = records.findLast(row => getRecordISODate(row) === today)
  const currentBoard = board?.date === today ? board : null
  const currentLive = live?.date === today ? live : null
  const panels = new Set([todayRecord?.openPanel, currentBoard?.open, currentLive?.open].filter(Boolean))
  const finished = Boolean(todayRecord?.closePanel || currentBoard?.close || currentLive?.closed) ||
    (side === "open" && panels.size > 0) || asOf.getTime() >= publicationTime(today)
  const target = !finished && panels.size ? today : nextExpectedMarketDate(records, today, finished)
  if (side === "close" && target === today && panels.size > 1) {
    throw new Error(`Conflicting Open panels for ${market} on ${today}. Check again shortly.`)
  }
  const knownOpenPanel = side === "close" && target === today
    ? canonicalPanel(todayRecord?.openPanel || currentBoard?.open || currentLive?.open || null) : null
  if (side === "close" && !knownOpenPanel) {
    return { kind: "waiting" as const, date: target, finished }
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
  if (selection === "one-shot") return { ...draw, selection, ...selectOneShot(analysis[side]) }
  const topFive = analysis[side].topFiveSuttas?.slice(0, IMPROVED_SUTTA_COUNT).map(pick => pick.sutta) ?? []
  const validTopFive = new Set(topFive).size === IMPROVED_SUTTA_COUNT &&
    topFive.every(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9)
  if (!validTopFive) throw new Error("V2 returned an incomplete Top-5 ranking. Try again.")
  if (selection === "avoid-two") {
    const avoidDigits = readDigitPair(analysis[side].absentDigits)
    if (!avoidDigits) throw new Error("The two predicted avoid digits are unavailable. Try again.")
    return { ...draw, selection, avoidDigits, topFive }
  }
  return { ...draw, selection, topFive }
}
