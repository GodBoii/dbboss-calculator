import { useEffect, useState } from "react"
import { indiaISODate } from "@/lib/india-time"
import { livePanels } from "@/lib/repeated-dp"
import { readResultBoard } from "@/lib/result-availability"

type Panels = Record<string, string>
type Feed = { date: string; open: Panels; close: Panels; stale: boolean }

function emptyFeed(date: string): Feed {
  return { date, open: {}, close: {}, stale: false }
}

export function useLiveOpens(date: string, selected: readonly string[], enabled: boolean, side: "open" | "close") {
  const [feed, setFeed] = useState(() => emptyFeed(date))
  // Editing a block must not restart polling when the selected markets are unchanged.
  const marketKey = selected.join("|")

  useEffect(() => {
    if (!enabled) return
    const markets = marketKey.split("|")
    const controller = new AbortController()
    const { signal } = controller
    let busy = false
    let refreshRequested = false
    const confirmed: Record<"open" | "close", Panels> = { open: {}, close: {} }

    function merge(open: Panels, close: Panels, stale: boolean) {
      setFeed(previous => {
        const current = previous.date === date ? previous : emptyFeed(date)
        return { date, open: { ...current.open, ...open }, close: { ...current.close, ...close }, stale }
      })
    }

    async function refresh() {
      if (signal.aborted || document.hidden || (date !== indiaISODate() && Date.now() >= Date.parse(date + "T00:00:00+05:30") + 27 * 3600000)) return
      if (busy) {
        refreshRequested = true
        return
      }
      busy = true
      try {
        let open: Panels = {}
        let close: Panels = {}
        let available = false
        try {
          const response = await fetch("/api/live-results", {
            cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          })
          if (response.ok) {
            const payload = await response.json()
            open = livePanels(payload, date, markets)
            close = livePanels(payload, date, markets, "close")
            available = true
          }
        } catch {
          // A verified board declaration can arrive before the Results service recovers.
          if (signal.aborted) return
        }
        if (signal.aborted) return
        if (available) {
          Object.assign(confirmed.open, open)
          Object.assign(confirmed.close, close)
          merge(open, close, false)
        }
        if (markets.every(market => open[market] && (side === "open" || close[market]))) return

        const board = await readResultBoard(new Date(), signal)
        if (signal.aborted) return
        const boardOpen: Panels = {}
        const boardClose: Panels = {}
        for (const market of markets) {
          const entry = board.get(market)
          if (entry?.date !== date || entry.kind !== "reported") continue
          if (!confirmed.open[market]) boardOpen[market] = entry.open
          if (entry.close && !confirmed.close[market] && (!confirmed.open[market] || confirmed.open[market] === entry.open)) {
            boardClose[market] = entry.close
          }
        }
        merge(boardOpen, boardClose, !available && !board.size)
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
  }, [date, marketKey, enabled, side])

  return feed.date === date ? feed : emptyFeed(date)
}
