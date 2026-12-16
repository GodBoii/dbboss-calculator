import type { AbsentDigitsPrediction } from "./absent-digits"
import type { CombinedAnalysis } from "./combined-prediction"
import { getDailyPrediction, getRecordISODate, putDailyPrediction, type PanelRecord } from "./db"
import { indiaISODate } from "./india-time"
import { MARKET_TIMINGS } from "./market-schedule"
import type { PredictionResult } from "./predictor"
import { canonicalPanel } from "./predictor/panel-utils"
import type { PresentDigitsPrediction } from "./present-digits"
import type { SuttaPick } from "./sutta-model"

type OneDigitPicks = { open: number; close: number }

type SavedPicks =
  | { version: "v2"; analysis: Extract<CombinedAnalysis, { status: "ready" }>; digits: OneDigitPicks | null }
  | { version: "v1"; prediction: PredictionResult; openSuttas: SuttaPick[]; closeSuttas: SuttaPick[];
      topFive?: { open: SuttaPick[]; close: SuttaPick[] };
      present: PresentDigitsPrediction | null; absent: AbsentDigitsPrediction | null }

export function completedDrawOn(records: PanelRecord[], date: string) {
  return records.find(row => getRecordISODate(row) === date &&
    canonicalPanel(row.openPanel) && canonicalPanel(row.closePanel)) ?? null
}

export function historyBeforeDraw(histories: Record<string, PanelRecord[]>, date: string) {
  return Object.fromEntries(Object.entries(histories).map(([market, rows]) => [
    market, rows.filter(row => {
      const drawDate = getRecordISODate(row)
      return drawDate !== null && drawDate < date
    }),
  ]))
}

export function isPreOpenRun(market: string, date: string, requestedAt: Date) {
  const timing = MARKET_TIMINGS[market]
  return Boolean(timing) && indiaISODate(requestedAt) === date &&
    requestedAt.getTime() < Date.parse(`${date}T00:00:00+05:30`) + timing.openMinutes * 60_000
}

export function offsetDrawDate(date: string, days: number) {
  const midnight = Date.parse(`${date}T00:00:00Z`)
  return new Date(midnight + days * 86_400_000).toISOString().slice(0, 10)
}

function storageKey(market: string, version: SavedPicks["version"], date: string) {
  // Two alternating slots keep today and yesterday without accumulating old forecasts.
  const day = Date.parse(`${date}T00:00:00Z`) / 86_400_000
  return `dbboss:daily-picks:v2:${market}:${version}:${day % 2}`
}

export async function readDailyPicks(market: string, date: string, version: SavedPicks["version"]): Promise<SavedPicks | null> {
  try {
    const entry = await getDailyPrediction(storageKey(market, version, date)) ??
      await getDailyPrediction(`dbboss:daily-picks:v1:${market}:${version}`)
    if (!entry || typeof entry !== "object" || !("date" in entry) || entry.date !== date ||
      !("picks" in entry) || !entry.picks || typeof entry.picks !== "object") return null
    const picks = entry.picks as SavedPicks
    if (picks.version !== version) return null
    if (picks.version === "v2") {
      return picks.analysis?.status === "ready" && picks.analysis.targetDate === date &&
        picks.analysis.prediction?.market === market && picks.analysis.open && picks.analysis.close ? picks : null
    }
    return picks.prediction?.market === market && indiaISODate(new Date(picks.prediction.analysisDateISO)) === date &&
      Array.isArray(picks.openSuttas) && Array.isArray(picks.closeSuttas) ? picks : null
  } catch {
    return null
  }
}

export async function saveDailyPicks(market: string, date: string, requestedAt: string, picks: SavedPicks) {
  try {
    await putDailyPrediction(storageKey(market, picks.version, date), { date, requestedAt, picks })
  } catch {
    // Storage can be unavailable. A completed draw can still be replayed.
  }
}
