import { useEffect, useState } from "react"
import { indiaISODate } from "@/lib/india-time"
import { liveOpenPanels } from "@/lib/repeated-dp"
import { readResultBoard } from "@/lib/result-availability"

type Feed = { panels: Record<string, string>; stale: boolean }

// The batch is keyed by date and market group, so a new selection starts with a clean feed.
export function useLiveOpens(date: string, markets: readonly string[], enabled: boolean) {
  const [feed, setFeed] = useState<Feed>({ panels: {}, stale: false })

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    let busy = false
    let refreshRequested = false
    const confirmed: Record<string, string> = {}

    async function refresh() {
      if (signal.aborted || document.hidden || date !== indiaISODate()) return
      if (busy) {
        refreshRequested = true
        return
      }
      busy = true
      try {
        let panels: Record<string, string> = {}
        let available = false
        try {
          const response = await fetch("/api/live-results", {
            cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          })
          if (response.ok) {
            panels = liveOpenPanels(await response.json(), date, markets)
            available = true
          }
        } catch {
          // A verified board declaration can arrive before the Results service recovers.
          if (signal.aborted) return
        }
        if (signal.aborted) return
        if (Object.keys(panels).length) {
          Object.assign(confirmed, panels)
          setFeed(previous => ({ panels: { ...previous.panels, ...panels }, stale: false }))
        }
        if (markets.every(market => panels[market])) return

        const board = await readResultBoard(new Date(), signal)
        if (signal.aborted) return
        const fallback: Record<string, string> = {}
        for (const market of markets) {
          const entry = board.get(market)
          if (!confirmed[market] && entry?.date === date && entry.kind === "reported") {
            fallback[market] = entry.open
          }
        }
        setFeed(previous => ({
          panels: { ...previous.panels, ...fallback },
          stale: !available && !board.size,
        }))
      } finally {
        busy = false
        if (refreshRequested) {
          refreshRequested = false
          void refresh()
        }
      }
    }

    void refresh()
    const timer = window.setInterval(refresh, 15_000)
    document.addEventListener("visibilitychange", refresh)
    window.addEventListener("online", refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
      window.removeEventListener("online", refresh)
    }
  }, [date, markets, enabled])

  return feed
}
