export const HISTORICAL_LOOKBACK_MONTHS = 28
export const SUTTA_PREDICTION_COUNT = 6
export const JODI_GRID_COUNT = SUTTA_PREDICTION_COUNT ** 2
export const PANEL_PREDICTION_COUNT = 10
export const COMBINED_PANEL_SHORTLIST_COUNT = 40

/**
 * Return an inclusive calendar-month cutoff. Calendar months are intentional:
 * a fixed day count drifts between 27 and 28 months as month lengths change.
 */
export function historicalCutoffISO(
  anchorISO: string,
  months = HISTORICAL_LOOKBACK_MONTHS,
): string {
  const anchor = new Date(`${anchorISO}T00:00:00Z`)
  if (Number.isNaN(anchor.getTime())) throw new Error(`Invalid history anchor: ${anchorISO}`)
  const targetDay = anchor.getUTCDate()
  anchor.setUTCDate(1)
  anchor.setUTCMonth(anchor.getUTCMonth() - months)
  const monthEnd = new Date(Date.UTC(
    anchor.getUTCFullYear(),
    anchor.getUTCMonth() + 1,
    0,
  )).getUTCDate()
  anchor.setUTCDate(Math.min(targetDay, monthEnd))
  return anchor.toISOString().slice(0, 10)
}

// Retain the full 28 months for the first day of the seven-day replay,
// even when the newest chart row is today's unfinished Open.
export function replayHistoryCutoffISO(newestISO: string): string {
  const start = new Date(`${newestISO}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() - 7)
  return historicalCutoffISO(start.toISOString().slice(0, 10))
}

/** Allow one week for non-draw days at the start of the lookback. */
export function coversHistoricalWindow(
  oldestISO: string | null | undefined,
  newestISO: string | null | undefined,
): boolean {
  if (!oldestISO || !newestISO) return false

  const startTolerance = new Date(`${historicalCutoffISO(newestISO)}T00:00:00Z`)
  startTolerance.setUTCDate(startTolerance.getUTCDate() + 7)
  return oldestISO <= startTolerance.toISOString().slice(0, 10)
}
