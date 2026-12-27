import { DAY_MARKETS, NIGHT_MARKETS } from "./analysis-markets"
import { getRecordISODate, type MarketHistorySnapshot } from "./db"
import { indiaISODate } from "./india-time"
import { ALL_PANELS } from "./predictor/panel-utils"

const BOARD_URL = "https://sattamatkaapi.live/api/results/board"
const MARKETS = [...DAY_MARKETS, ...NIGHT_MARKETS]
const legalPanels = new Set(ALL_PANELS)
const slugs = new Map(MARKETS.map(market => [market.toLowerCase().replaceAll(" ", "-"), market]))
const DAY_MS = 86_400_000

type Declaration =
  | { kind: "holiday"; date: string }
  | { kind: "pending"; date: string }
  | { kind: "reported"; date: string; open: string; close: string | null; observedAt: number }

type Board = ReadonlyMap<string, Declaration>
type PhaseStatus = "Confirmed" | "Awaiting chart" | "Pending" | "Unverified"

export interface MarketResultAvailability {
  market: string
  date: string
  open: PhaseStatus
  close: PhaseStatus
}

export function parseResultBoard(payload: unknown, asOf: Date, includeHolidays = false): Board {
  if (!payload || typeof payload !== "object" || !("data" in payload) || !Array.isArray(payload.data)) {
    throw new Error("Result board returned an invalid response.")
  }
  const today = indiaISODate(asOf)
  const yesterday = indiaISODate(new Date(asOf.getTime() - DAY_MS))
  const board = new Map<string, Declaration>()
  const seen = new Set<string>()
  for (const row of payload.data) {
    if (!row || typeof row !== "object" || typeof row.slug !== "string") continue
    const market = slugs.get(row.slug)
    if (!market || (row.resultDate !== today && row.resultDate !== yesterday) || row.marketDate !== row.resultDate) continue
    if (seen.has(market)) {
      board.delete(market)
      continue
    }
    seen.add(market)
    if (includeHolidays && row.status === "holiday" && row.holiday === true && row.offToday === true
      && row.openPana == null && row.closePana == null && row.result == null) {
      board.set(market, { kind: "holiday", date: row.resultDate })
      continue
    }
    if (row.status === "pending" && !row.openPana && !row.closePana) {
      board.set(market, { kind: "pending", date: row.resultDate })
      continue
    }
    if (row.source !== "dpboss-boston" || row.verified !== true || typeof row.openPana !== "string"
      || !legalPanels.has(row.openPana) || typeof row.updatedAt !== "string") continue
    const observedAt = Date.parse(row.updatedAt)
    if (!Number.isFinite(observedAt) || observedAt > asOf.getTime()) continue
    if (row.status === "open" && !row.closePana) {
      board.set(market, { kind: "reported", date: row.resultDate, open: row.openPana, close: null, observedAt })
    } else if (row.status === "closed" && typeof row.closePana === "string" && legalPanels.has(row.closePana)) {
      board.set(market, { kind: "reported", date: row.resultDate, open: row.openPana, close: row.closePana, observedAt })
    }
  }
  return board
}

/** Keep live declarations separate from the dated chart and saved history. */
export async function readResultBoard(asOf: Date, signal: AbortSignal, includeHolidays = false): Promise<Board> {
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener("abort", abort, { once: true })
  if (signal.aborted) abort()
  const timeout = setTimeout(() => controller.abort(), 2_500)
  try {
    const response = await fetch(BOARD_URL, {
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    })
    if (!response.ok) return new Map()
    return parseResultBoard(await response.json(), asOf, includeHolidays)
  } catch {
    return new Map()
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener("abort", abort)
  }
}

function chartRow(snapshot: MarketHistorySnapshot | undefined, date: string) {
  return snapshot?.records.findLast(row => getRecordISODate(row) === date)
}

export function boardReportsChange(board: Board, market: string, snapshot: MarketHistorySnapshot): boolean {
  const declaration = board.get(market)
  // A successful fetch can still return the previous panel while a correction propagates.
  if (declaration?.kind !== "reported") return false
  const row = chartRow(snapshot, declaration.date)
  return declaration.open !== row?.openPanel || (declaration.close !== null && declaration.close !== row?.closePanel)
}

export function boardConfirmsLiveResult(
  board: Board,
  market: string,
  date: string,
  result: { openPanel: string; closePanel: string | null },
): boolean {
  const declaration = board.get(market)
  return declaration?.kind === "reported" && declaration.date === date
    && declaration.open === result.openPanel && declaration.close === result.closePanel
}

export function describeMarketResults(
  board: Board,
  snapshots: Record<string, MarketHistorySnapshot>,
  asOf: Date,
): MarketResultAvailability[] {
  const date = indiaISODate(asOf)
  return MARKETS.map(market => {
    const declaration = board.get(market)
    const marketDate = declaration?.date ?? date
    const row = chartRow(snapshots[market], marketDate)
    function phase(recorded: string | undefined, reported: string | null): PhaseStatus {
      if (reported && recorded !== reported) return "Awaiting chart"
      if (recorded) return "Confirmed"
      return declaration ? "Pending" : "Unverified"
    }
    return {
      market,
      date: marketDate,
      open: phase(row?.openPanel, declaration?.kind === "reported" ? declaration.open : null),
      close: phase(row?.closePanel, declaration?.kind === "reported" ? declaration.close : null),
    }
  })
}
