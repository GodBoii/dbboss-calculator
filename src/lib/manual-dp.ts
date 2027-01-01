import { loadAnalysisHistory } from "./analysis-history"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { indiaISODate } from "./india-time"
import { livePanels, scoreDraws } from "./repeated-dp"
import type { BatchRequest, BatchResult } from "./repeated-dp.worker"
import { readResultBoard } from "./result-availability"

export type MarketSelection = Required<Pick<BatchRequest, "date" | "side" | "model" | "markets">>
export type ManualImport = Awaited<ReturnType<typeof loadManualDp>>

async function currentOpens({ date, markets }: MarketSelection, signal: AbortSignal) {
  let live: Record<string, string> = {}
  try {
    const response = await fetch("/api/live-results", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]), cache: "no-store",
    })
    if (response.ok) live = livePanels(await response.json(), date, markets)
  } catch {
    signal.throwIfAborted()
    // The verified board and dated charts can still supply a declared Open.
  }
  if (markets.some(name => !live[name])) {
    const board = await readResultBoard(new Date(), signal)
    for (const name of markets) {
      const entry = board.get(name)
      if (entry?.kind === "reported" && entry.date === date) live[name] ??= entry.open
    }
  }
  return live
}

export async function loadManualDp(selection: MarketSelection, signal: AbortSignal) {
  const { date, side, markets } = selection
  const [{ histories, unavailable }, live] = await Promise.all([
    loadAnalysisHistory(false, signal),
    side === "close" && date === indiaISODate() ? currentOpens(selection, signal) : {},
  ])
  signal.throwIfAborted()
  const missing = markets.find(name => unavailable[name] || !histories[name]?.length)
  if (missing) throw new Error("History unavailable for " + missing + ". Retry or deselect this market.")
  const opens: Record<string, string> = {}
  if (side === "close") {
    const draws = scoreDraws(date, markets, histories, null, live)
    const waiting = draws.filter(draw => !draw.panel)
    if (waiting.length) throw new Error("Missing Open for " + waiting.map(draw => draw.market).join(", ") +
      ". Choose Open, deselect these markets or try another date.")
    for (const draw of draws) if (draw.panel) opens[draw.market] = draw.panel
  }

  const names = new Set([...POOLED_ANALYSIS_MARKETS, ...markets])
  const pool = Object.fromEntries([...names].map(name => [name, histories[name]]))
  const worker = new Worker(new URL("./repeated-dp.worker.ts", import.meta.url))
  const timeout = AbortSignal.timeout(90000)
  const stop = AbortSignal.any([signal, timeout])
  try {
    const result = await new Promise<Extract<BatchResult, { lists: unknown }>>((resolve, reject) => {
      stop.addEventListener("abort", () => reject(new Error("Ranking timed out. Try fewer markets.")), { once: true })
      worker.onerror = () => reject(new Error("Could not calculate the rankings. Try again."))
      worker.onmessage = ({ data }: MessageEvent<BatchResult>) => {
        if ("lists" in data) resolve(data)
        else reject(new Error("error" in data ? data.error : data.unavailable))
      }
      worker.postMessage({ ...selection, opens, histories: pool } satisfies BatchRequest)
    })
    const actuals = scoreDraws(date, markets, histories, null, {}, side)
    return { lists: result.lists, shortHistory: result.shortHistory,
      panels: Object.fromEntries(actuals.map(draw => [draw.market, draw.panel])) }
  } finally {
    worker.terminate()
  }
}
