import { analyzeMegaMarket, type MegaReport } from "./mega-analysis"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import { analysisMarketDate } from "./market-history-freshness"

declare const __webpack_hash__: string

export type MegaRequest = { markets: string[]; histories: Record<string, PanelRecord[]>; asOf: number }
export type MegaEvent =
  | { kind: "progress"; market: string; done: number; total: number }
  | { kind: "report"; market: string; report: MegaReport }
  | { kind: "failed"; market: string; message: string }

function send(event: MegaEvent) { self.postMessage(event) }

// Keep one report per market. A refreshed timestamp alone doesn't change a forecast.
async function reportSlot(market: string, histories: MegaRequest["histories"], now: Date) {
  try {
    if (!globalThis.caches || !globalThis.crypto?.subtle) return null
    const today = analysisMarketDate(market, now, histories[market])
    const inputs = [...new Set([...POOLED_ANALYSIS_MARKETS, market])].map(name =>
      [name, histories[name].filter(row => name === market || (row.openPanel && row.closePanel))
        .map(row => [getRecordISODate(row), row.openPanel, row.closePanel])])
    const bytes = new TextEncoder().encode(JSON.stringify([__webpack_hash__, today, inputs]))
    const hash = await crypto.subtle.digest("SHA-256", bytes)
    const fingerprint = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("")
    const cache = await caches.open("dbboss-mega-reports")
    const url = new URL("/_local/mega", self.location.origin)
    url.searchParams.set("market", market)
    const saved = await cache.match(url)
    const report: MegaReport | null = saved?.headers.get("x-input") === fingerprint ? await saved.json() : null
    return { cache, url, fingerprint, report: report?.market === market && Array.isArray(report.results) ? report : null }
  } catch {
    return null // Storage may be disabled or evicted.
  }
}

// Each worker owns one run. Subsequent jobs only send the next market name.
let snapshot: MegaRequest | undefined
self.onmessage = async ({ data }: MessageEvent<MegaRequest | string>) => {
  if (typeof data !== "string") snapshot = data
  if (!snapshot) throw new Error("Missing Mega Analysis history.")
  const { histories, asOf } = snapshot
  const markets = typeof data === "string" ? [data] : data.markets
  const now = new Date(asOf)
  for (const market of markets) {
    try {
      const slot = await reportSlot(market, histories, now)
      const report = slot?.report ?? analyzeMegaMarket(market, histories, now, (done, total) =>
        send({ kind: "progress", market, done, total }))
      if (slot && !slot.report) {
        await slot.cache.put(slot.url, new Response(JSON.stringify(report), {
          headers: { "x-input": slot.fingerprint },
        })).catch(() => {}) // A full cache doesn't invalidate the computed result.
      }
      send({ kind: "report", market, report })
    } catch (error) {
      send({ kind: "failed", market, message: error instanceof Error ? error.message : "Replay failed." })
    }
  }
}
