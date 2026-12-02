import { getRecordISODate, type PanelRecord } from "./db"
import { indiaISODate } from "./india-time"
import { RESULT_CHECK_TIMINGS, type MarketSide } from "./market-schedule"
import { coversHistoricalWindow } from "./prediction-contract"

const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000
const RESULT_CHECK_LEAD_MINUTES = 10
const RESULT_GRACE_MINUTES = 10
const RESULT_RETRY_MS = 60_000
const DAY_MS = 86_400_000

type MarketHistoryStatus =
  | { kind: "refresh" }
  | { kind: "current" }
  | { kind: "waiting"; date: string; side: MarketSide; overdue: boolean; shouldRetry: boolean }

function usuallyClosedThisWeekday(dates: string[], marketDate: string): boolean {
  const target = new Date(`${marketDate}T00:00:00Z`)
  const cutoff = new Date(target)
  cutoff.setUTCDate(cutoff.getUTCDate() - 84)
  const cutoffISO = cutoff.toISOString().slice(0, 10)
  const recent = dates.filter((date) => date >= cutoffISO && date < marketDate)
  return recent.length >= 30
    && !recent.some((date) => new Date(`${date}T00:00:00Z`).getUTCDay() === target.getUTCDay())
}

export function getMarketHistoryStatus(
  records: PanelRecord[],
  market: string,
  now: Date,
  verifiedAt: number | null,
): MarketHistoryStatus {
  const currentTime = now.getTime()
  if (records.length < 50 || verifiedAt === null || !Number.isFinite(verifiedAt) || verifiedAt <= 0
    || verifiedAt > currentTime + 60_000 || currentTime - verifiedAt >= CACHE_MAX_AGE_MS) {
    return { kind: "refresh" }
  }
  const byDate = new Map<string, PanelRecord>()
  for (const row of records) {
    const date = getRecordISODate(row)
    if (date) byDate.set(date, row)
  }
  const dates = [...byDate.keys()].sort()
  const newest = dates.at(-1)
  if (!newest || !coversHistoricalWindow(dates[0], newest)) return { kind: "refresh" }
  const timing = RESULT_CHECK_TIMINGS[market]
  if (!timing) return { kind: "current" }

  // A Close time past 24:00 is still part of the original market date.
  const today = indiaISODate(now)
  const yesterday = indiaISODate(new Date(currentTime - DAY_MS))
  let pending: MarketHistoryStatus = { kind: "current" }
  for (const date of [today, yesterday]) {
    const row = byDate.get(date)
    if (!row && usuallyClosedThisWeekday(dates, date)) continue
    const midnight = Date.parse(`${date}T00:00:00+05:30`)
    for (const side of ["close", "open"] as const) {
      const panel = side === "close" ? row?.closePanel : row?.openPanel
      if (/^\d{3}$/.test(panel ?? "")) continue
      const scheduledAt = midnight + (side === "close" ? timing.closeMinutes : timing.openMinutes) * 60_000
      const checkAt = scheduledAt - RESULT_CHECK_LEAD_MINUTES * 60_000
      if (currentTime < checkAt) continue
      const status = {
        kind: "waiting",
        date,
        side,
        overdue: currentTime >= scheduledAt + RESULT_GRACE_MINUTES * 60_000,
        shouldRetry: verifiedAt < checkAt || currentTime - verifiedAt >= RESULT_RETRY_MS,
      } as const
      if (status.overdue) return status
      if (pending.kind === "current") pending = status
    }
  }
  return pending
}

/** Estimate the next operating date from verified history when no dated result is present. */
export function nextExpectedMarketDate(records: PanelRecord[], date: string, hasClosed = false): string {
  const dates = records.map(getRecordISODate).filter(value => value !== null)
  if (!hasClosed && dates.includes(date)) return date
  const start = Date.parse(`${date}T00:00:00Z`) + (hasClosed ? DAY_MS : 0)
  for (let day = 0; day < 7; day++) {
    const candidate = new Date(start + day * DAY_MS).toISOString().slice(0, 10)
    if (!usuallyClosedThisWeekday(dates, candidate)) return candidate
  }
  return new Date(start).toISOString().slice(0, 10)
}

export function analysisMarketDate(market: string, asOf: Date, records: PanelRecord[]): string {
  const today = indiaISODate(asOf)
  const timing = RESULT_CHECK_TIMINGS[market]
  if (!timing || timing.closeMinutes < 1440) return today
  const elapsed = asOf.getTime() - Date.parse(`${today}T00:00:00+05:30`)
  if (elapsed >= 3 * 60 * 60_000) return today
  const previous = indiaISODate(new Date(asOf.getTime() - DAY_MS))
  const latest = records.at(-1)
  return latest && getRecordISODate(latest) === previous && latest.openPanel && !latest.closePanel ? previous : today
}

/** A complete recent snapshot can fall back offline until a missing result is overdue. */
export function isMarketHistoryFresh(
  records: PanelRecord[],
  market: string,
  now: Date,
  verifiedAt = records.reduce((oldest, row) => Math.min(oldest, row.savedAt), Infinity),
): boolean {
  const status = getMarketHistoryStatus(records, market, now, verifiedAt)
  return status.kind === "current" || (status.kind === "waiting" && !status.overdue)
}
