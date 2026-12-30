import { assembleChart } from "./assemble-chart"
import { fetchIndependentChartRows } from "./panel-history-supplement"
import {
  filterRecordsByRecentHistory, getMarketHistorySnapshots, getRecordISODate, normalizeRecords, saveHistorySnapshots,
  type MarketHistorySnapshot, type VerifiedHistorySnapshot,
} from "./db"
import { getMarketHistoryStatus, isMarketHistoryFresh } from "./market-history-freshness"
import { coversHistoricalWindow } from "./prediction-contract"
import { INDIA_TIMEZONE, indiaISODate } from "./india-time"
import { ANALYSIS_MARKET_URLS, DAY_MARKETS, NIGHT_MARKETS, POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { boardReportsChange, describeMarketResults, readResultBoard, type MarketResultAvailability } from "./result-availability"

export const MARKET_URLS = ANALYSIS_MARKET_URLS

export class HistorySyncError extends Error {
  constructor(message: string, public readonly availability: MarketResultAvailability[]) {
    super(message)
    this.name = "HistorySyncError"
  }
}

const DAY_MS = 86_400_000
const checkedTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: INDIA_TIMEZONE,
  dateStyle: "medium",
  timeStyle: "short",
})

function lastCompleteDate({ records }: MarketHistorySnapshot): string | null {
  const last = records.findLast(row => row.openPanel && row.closePanel)
  return last ? getRecordISODate(last) : null
}

function formatCheckedTime(verifiedAt: number | null): string {
  return verifiedAt === null ? "not yet verified on this device" : `${checkedTime.format(verifiedAt)} IST`
}

function additionalMarketHistoryIssue(snapshot: MarketHistorySnapshot, market: string, now: Date, source: "cache" | "network" = "cache"): string | null {
  if (POOLED_ANALYSIS_MARKETS.includes(market)) return null
  const completedISO = lastCompleteDate(snapshot)
  const today = indiaISODate(now)
  const age = completedISO ? Date.parse(today) - Date.parse(completedISO) : Infinity
  const status = getMarketHistoryStatus(snapshot.records, market, now, snapshot.verifiedAt)
  if (age < 3 * DAY_MS && (status.kind === "current" || (status.kind === "waiting" && !status.overdue))) return null
  // Some charts publish both panels together at Close. A successful refresh
  // through yesterday supports today's forecast while the live draw is pending.
  if (source === "network" && age === DAY_MS && status.kind === "waiting" && status.date === today) return null
  return `${market} history is not current. Latest completed result: ${completedISO ?? "unavailable"}. Last checked: ${formatCheckedTime(snapshot.verifiedAt)}. Predictions are unavailable until the source updates.`
}

function historyNotice(markets: string[], snapshots: Record<string, MarketHistorySnapshot>, now: Date): string {
  const current = indiaISODate(now)
  const notices: string[] = []
  for (const market of markets) {
    const snapshot = snapshots[market]
    const status = getMarketHistoryStatus(snapshot.records, market, now, snapshot.verifiedAt)
    if (status.kind === "waiting" && status.overdue) {
      const side = status.side === "open" ? "Open" : "Close"
      notices.push(`${market} ${side} for ${status.date} is pending. Last checked ${formatCheckedTime(snapshot.verifiedAt)}.`)
      continue
    }
    const completedISO = lastCompleteDate(snapshot)
    if (completedISO && Date.parse(current) - Date.parse(completedISO) >= 3 * DAY_MS) {
      notices.push(`${market} last completed on ${completedISO}. Last checked ${formatCheckedTime(snapshot.verifiedAt)}.`)
    }
  }
  return notices.join(" ")
}

async function fetchMarketHistory(market: string, signal: AbortSignal, date: string, fresh: boolean): Promise<VerifiedHistorySnapshot> {
  const url = MARKET_URLS[market]
  const query = new URLSearchParams({ url, market, format: "source" })
  if (fresh) query.set("fresh", String(Date.now()))
  const independent = fetchIndependentChartRows(market, { signal }).catch(() => null)
  const response = await fetch(`/api/scrape?${query}`, { signal, cache: "no-store" })
  if (!response.ok) throw new Error(`Could not refresh ${market}. Saved history was kept. Try again.`)

  let panels: unknown
  let verifiedAt: number
  const scrapedAt = response.headers.get("X-Scraped-At")
  if (scrapedAt) {
    const chart = await assembleChart(await response.text(), market, new URL(url).pathname, independent, signal)
    panels = chart.panels
    verifiedAt = Date.parse(scrapedAt)
  } else {
    // A deployment rollback can still return the original assembled response.
    const body: unknown = await response.json()
    if (!body || typeof body !== "object" || !("panels" in body) || !("scrapedAt" in body) || typeof body.scrapedAt !== "string") {
      throw new Error(`Invalid ${market} history response.`)
    }
    panels = body.panels
    verifiedAt = Date.parse(body.scrapedAt)
  }
  if (!Number.isFinite(verifiedAt) || Math.abs(Date.now() - verifiedAt) > 5 * 60_000) {
    throw new Error(`${market} returned an old history snapshot. Try again.`)
  }
  const records = filterRecordsByRecentHistory(normalizeRecords(panels, market, verifiedAt)
    .filter(row => (getRecordISODate(row) ?? "") <= date))
  if (records.length < 50) throw new Error(`${market} returned too little history. Saved history was kept.`)
  const oldest = getRecordISODate(records[0])
  const newest = getRecordISODate(records[records.length - 1])
  if (!coversHistoricalWindow(oldest, newest)) {
    throw new Error(`${market} returned a truncated history window. Saved history was kept.`)
  }
  const result = { records, verifiedAt }
  const historyIssue = additionalMarketHistoryIssue(result, market, new Date(), "network")
  if (historyIssue) throw new Error(historyIssue)
  return result
}

/** Reuse current device history and refresh the due markets in the fitted pool. */
export async function loadAnalysisHistory(forceRefresh: boolean, signal: AbortSignal, selectedMarket?: string, asOf = new Date(), scope: "single" | "all" = "single") {
  signal.throwIfAborted()
  if (selectedMarket && !Object.hasOwn(MARKET_URLS, selectedMarket)) throw new Error("Unknown analysis market.")
  // Top 5 uses both Supreme charts when available. Only the selected market
  // and the original fitted pool are required for a single-market run.
  const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]
  const [cached, board] = await Promise.all([getMarketHistorySnapshots(markets), readResultBoard(asOf, signal)])
  signal.throwIfAborted()
  const date = indiaISODate(asOf)
  for (const snapshot of Object.values(cached)) {
    snapshot.records = snapshot.records.filter(row => (getRecordISODate(row) ?? "") <= date)
  }
  const due = markets.filter(market => {
    const snapshot = cached[market]
    const status = getMarketHistoryStatus(snapshot.records, market, asOf, snapshot.verifiedAt)
    return forceRefresh || status.kind === "refresh" || (status.kind === "waiting" && status.shouldRetry)
      || boardReportsChange(board, market, snapshot) || additionalMarketHistoryIssue(snapshot, market, asOf) !== null
  })
  const unavailable: Record<string, string> = {}
  const result = (snapshots: Record<string, MarketHistorySnapshot>, notice: string) => ({
    unavailable,
    selectedDeclaration: selectedMarket ? board.get(selectedMarket) : undefined,
    histories: Object.fromEntries(markets.map(market => [market, unavailable[market] ? [] : snapshots[market].records])),
    availability: describeMarketResults(board, snapshots, asOf),
    notice,
  })
  if (!due.length) return result(cached, historyNotice(markets, cached, asOf))

  const controller = new AbortController()
  const batch = controller.signal
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener("abort", abort, { once: true })
  const deadline = new Error("History requests timed out. Try again.")
  const timeout = setTimeout(() => controller.abort(deadline), 45_000)
  const refreshed: Record<string, VerifiedHistorySnapshot> = {}
  const failures: Record<string, string> = {}
  const toMessage = (error: unknown) => error instanceof Error ? error.message : "Could not load market history."
  let next = 0
  async function consume() {
    while (next < due.length) {
      const market = due[next++]
      try {
        batch.throwIfAborted()
        refreshed[market] = await fetchMarketHistory(market, batch, date, forceRefresh || boardReportsChange(board, market, cached[market]))
      } catch (error) {
        failures[market] = batch.reason === deadline ? deadline.message : toMessage(error)
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, due.length) }, consume))
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener("abort", abort)
  }
  signal.throwIfAborted()
  const { saved, rejected } = Object.keys(refreshed).length
    ? await saveHistorySnapshots(refreshed, signal) : { saved: {}, rejected: {} }
  signal.throwIfAborted()
  Object.assign(failures, rejected)
  const snapshots = { ...cached, ...saved }
  const pending = historyNotice(markets, snapshots, new Date())
  const failed = markets.filter(market => failures[market])
  for (const market of failed) {
    const snapshot = snapshots[market]
    if (forceRefresh || !isMarketHistoryFresh(snapshot.records, market, asOf, snapshot.verifiedAt ?? undefined)
      || additionalMarketHistoryIssue(snapshot, market, asOf) !== null) unavailable[market] = failures[market]
  }
  const blocked = failed.find(market => unavailable[market] &&
    ((scope === "single" && market === selectedMarket) || POOLED_ANALYSIS_MARKETS.includes(market)))
  if (blocked) {
    const lastChecked = formatCheckedTime(snapshots[blocked].verifiedAt)
    throw new HistorySyncError(`${failures[blocked]} Last checked ${lastChecked}. ${pending}`.trim(),
      describeMarketResults(board, snapshots, asOf))
  }
  const fallback = failed.filter(market => !unavailable[market])
  const warning = fallback.length ? `Using saved history for ${fallback.join(", ")}. Source verification was unavailable.` : ""
  const omitted = Object.keys(unavailable)
  const partial = omitted.length ? `Top 5 excludes unavailable charts for ${omitted.join(", ")}.` : ""
  return result(snapshots, [warning, partial, pending].filter(Boolean).join(" "))
}
