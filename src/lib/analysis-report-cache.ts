import { APP_VERSION } from "./app-version"
import type { MetricsRequest } from "./analysis-metrics.worker"

declare const __webpack_hash__: string

// Historical reports depend on the chart contents, not the last refresh time.
function chart(rows: MetricsRequest["records"]) {
  return rows.map(row => [
    row.market, row.dateRangeStart, row.dateRangeEnd, row.day, row.openPanel, row.closePanel,
    row.openSutta, row.closeSutta, row.jodi, row.openObservedAt, row.closeObservedAt,
  ])
}

export async function reportSlot(request: MetricsRequest, mode: "v1" | "panel" | "sutta") {
  try {
    if (!globalThis.caches || !globalThis.crypto?.subtle) return null
    const version = mode === "v1" ? "v1" : "v2"
    const url = new URL(`/_local/${version}-report`, self.location.origin)
    url.search = new URLSearchParams({ market: request.market, count: String(request.copyCount), mode }).toString()
    const bytes = new TextEncoder().encode(JSON.stringify([
      APP_VERSION, typeof __webpack_hash__ === "string" ? __webpack_hash__ : self.location.href,
      chart(request.records), Object.entries(request.allMarkets).map(([name, rows]) => [name, chart(rows)]),
    ]))
    const hash = await crypto.subtle.digest("SHA-256", bytes)
    const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")
    const cache = await caches.open(`dbboss-${version}-reports`)
    const saved = await cache.match(url)
    const report: unknown = saved?.headers.get("x-input-sha256") === fingerprint ? await saved.json() : null
    const valid = report && typeof report === "object" && "kind" in report &&
      report.kind === (version === "v1" ? "ready" : "metrics") && "backtest" in report && "accuracy" in report
    return {
      report: valid ? report : null,
      async save(value: object) {
        await cache.put(url, new Response(JSON.stringify(value), {
          headers: { "Content-Type": "application/json", "x-input-sha256": fingerprint },
        })).catch(() => {}) // Storage pressure must not discard the computed report.
      },
    }
  } catch {
    return null // Recompute if storage is blocked, evicted or unreadable.
  }
}
