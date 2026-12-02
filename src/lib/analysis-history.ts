import {
  filterRecordsByRecentHistory, getMarketHistorySnapshots, getRecordISODate, normalizeRecords, saveHistorySnapshots,
  type MarketHistorySnapshot, type VerifiedHistorySnapshot,
} from "./db"
import { getMarketHistoryStatus, isMarketHistoryFresh } from "./market-history-freshness"
import { coversHistoricalWindow } from "./prediction-contract"
import { INDIA_TIMEZONE, indiaISODate } from "./india-time"
import { ANALYSIS_MARKET_URLS, POOLED_ANALYSIS_MARKETS, getAnalysisMarketIssue } from "./analysis-markets"

export const MARKET_URLS = ANALYSIS_MARKET_URLS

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

function additionalMarketHistoryIssue(snapshot: MarketHistorySnapshot, market: string, now: Date): string | null {
  if (POOLED_ANALYSIS_MARKETS.includes(market)) return null
  const completedISO = lastCompleteDate(snapshot)
  if (completedISO && Date.parse(indiaISODate(now)) - Date.parse(completedISO) < 3 * DAY_MS
    && isMarketHistoryFresh(snapshot.records, market, now, snapshot.verifiedAt ?? undefined)) return null
  return `${market} history is not current. Latest completed result: ${completedISO ?? "unavailable"}. Last checked: ${formatCheckedTime(snapshot.verifiedAt)}. Predictions are unavailable until the source updates.`
}

function historyNotice(snapshots: Record<string, MarketHistorySnapshot>, now: Date): string {
  const current = indiaISODate(now)
  const notices: string[] = []
  for (const [market, snapshot] of Object.entries(snapshots)) {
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

async function fetchMarketHistory(market: string, signal: AbortSignal): Promise<VerifiedHistorySnapshot> {
  // The unique URL also bypasses fallback entries held by older service workers.
  const query = new URLSearchParams({ url: MARKET_URLS[market], market, fresh: String(Date.now()) })
  const response = await fetch(`/api/scrape?${query}`, { signal, cache: "no-store" })
  if (!response.ok) throw new Error(`Could not refresh ${market}. Saved history was kept. Try again.`)
  const body: unknown = await response.json()
  if (!body || typeof body !== "object" || !("panels" in body) || !("scrapedAt" in body) || typeof body.scrapedAt !== "string") {
    throw new Error(`Invalid ${market} history response.`)
  }
  const verifiedAt = Date.parse(body.scrapedAt)
  if (!Number.isFinite(verifiedAt) || Math.abs(Date.now() - verifiedAt) > 5 * 60_000) {
    throw new Error(`${market} returned an old history snapshot. Try again.`)
  }
  const records = filterRecordsByRecentHistory(normalizeRecords(body.panels, market, verifiedAt))
  if (records.length < 50) throw new Error(`${market} returned too little history. Saved history was kept.`)
  const oldest = getRecordISODate(records[0])
  const newest = getRecordISODate(records[records.length - 1])
  if (!coversHistoricalWindow(oldest, newest)) {
    throw new Error(`${market} returned a truncated history window. Saved history was kept.`)
  }
  const result = { records, verifiedAt }
  const historyIssue = additionalMarketHistoryIssue(result, market, new Date())
  if (historyIssue) throw new Error(historyIssue)
  return result
}

/** Reuse current device history and refresh the due markets in the fitted pool. */
export async function loadAnalysisHistory(forceRefresh: boolean, signal: AbortSignal, selectedMarket?: string) {
  signal.throwIfAborted()
  if (selectedMarket && !Object.hasOwn(MARKET_URLS, selectedMarket)) throw new Error("Unknown analysis market.")
  const issue = selectedMarket ? getAnalysisMarketIssue(selectedMarket) : null
  if (issue) throw new Error(issue)

  const markets = [...POOLED_ANALYSIS_MARKETS]
  if (selectedMarket && !markets.includes(selectedMarket)) markets.push(selectedMarket)
  const cached = await getMarketHistorySnapshots(markets)
  signal.throwIfAborted()
  const now = new Date()
  const due = markets.filter(market => {
    const snapshot = cached[market]
    const status = getMarketHistoryStatus(snapshot.records, market, now, snapshot.verifiedAt)
    return forceRefresh || status.kind === "refresh" || (status.kind === "waiting" && status.shouldRetry)
      || additionalMarketHistoryIssue(snapshot, market, now) !== null
  })
  const result = (snapshots: Record<string, MarketHistorySnapshot>, notice: string) => ({
    histories: Object.fromEntries(markets.map(market => [market, snapshots[market].records])),
    notice,
  })
  if (!due.length) return result(cached, historyNotice(cached, now))

  const controller = new AbortController()
  const batch = controller.signal
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener("abort", abort, { once: true })
  const deadline = new Error("History requests timed out. Try again.")
  const timeout = setTimeout(() => controller.abort(deadline), 45_000)
  const refreshed: Record<string, VerifiedHistorySnapshot> = {}
  let next = 0
  async function consume() {
    while (next < due.length) {
      batch.throwIfAborted()
      const market = due[next++]
      refreshed[market] = await fetchMarketHistory(market, batch)
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, due.length) }, consume))
    batch.throwIfAborted()
  } catch (error) {
    controller.abort()
    signal.throwIfAborted()
    const checkedAt = new Date()
    if (!forceRefresh && markets.every(market => {
      const snapshot = cached[market]
      return isMarketHistoryFresh(snapshot.records, market, checkedAt, snapshot.verifiedAt ?? undefined)
        && !additionalMarketHistoryIssue(snapshot, market, checkedAt)
    })) {
      return result(cached, "Using the complete saved history snapshot. Network refresh was unavailable.")
    }
    const pending = historyNotice(cached, checkedAt)
    const previousChecks = due.flatMap(market => cached[market].verifiedAt ?? [])
    const savedStatus = previousChecks.length
      ? ` Earliest saved check for the markets being refreshed was ${formatCheckedTime(Math.min(...previousChecks))}.`
      : ""
    const message = batch.reason === deadline ? deadline.message
      : error instanceof Error ? error.message : "Could not load market history."
    throw new Error(pending ? `${message} ${pending}` : message + savedStatus, { cause: error })
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener("abort", abort)
  }
  const saved = await saveHistorySnapshots(refreshed, signal)
  signal.throwIfAborted()
  const snapshots = { ...cached, ...saved }
  return result(snapshots, historyNotice(snapshots, new Date()))
}
