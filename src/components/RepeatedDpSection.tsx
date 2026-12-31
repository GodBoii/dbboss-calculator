"use client"

import { useEffect, useState, type CSSProperties } from "react"
import { loadAnalysisHistory } from "@/lib/analysis-history"
import { POOLED_ANALYSIS_MARKETS } from "@/lib/analysis-markets"
import { formatBetForCopy } from "@/lib/bet-copy-format"
import { indiaISODate } from "@/lib/india-time"
import { replayHistoryCutoffISO } from "@/lib/prediction-contract"
import { OPEN_BATCHES, replayOpens, type repeatedDp } from "@/lib/repeated-dp"
import { useLiveOpens } from "./useLiveOpens"
import type { BatchRequest, BatchResult } from "@/lib/repeated-dp.worker"
import styles from "./RepeatedDpSection.module.css"

const shortName = (market: string) => market.replace(/ (Day|Night)$/, "")

export default function RepeatedDpSection() {
  const [index, setIndex] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [today, setToday] = useState(() => indiaISODate())
  const [selected, setSelected] = useState<string | null>(null)
  const date = selected ?? today
  const earliest = replayHistoryCutoffISO(today)
  const batch = OPEN_BATCHES[index]

  function selectDate(value: string) {
    if (value >= earliest && value <= today) setSelected(value === today ? null : value)
  }

  function moveDay(days: number) {
    const next = new Date(date + "T00:00:00Z")
    next.setUTCDate(next.getUTCDate() + days)
    selectDate(next.toISOString().slice(0, 10))
  }

  useEffect(() => {
    const update = () => setToday(indiaISODate())
    const timer = setTimeout(update, Date.parse(today + "T00:00:00+05:30") + 86400000 - Date.now() + 100)
    document.addEventListener("visibilitychange", update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", update)
    }
  }, [today])

  return (
    <section className={styles.card} aria-labelledby="dp-title">
      <header>
        <h1 id="dp-title">Repeated DP</h1>
        <button type="button" disabled={!selected} onClick={() => setSelected(null)}>
          {selected ? "Back to today" : "Today · IST"}
        </button>
      </header>
      <div className={styles.date}>
        <button type="button" aria-label="Previous day" disabled={date <= earliest} onClick={() => moveDay(-1)}>‹</button>
        <input type="date" aria-label="Open date (IST)" value={date} min={earliest} max={today}
          onChange={event => selectDate(event.currentTarget.value)} />
        <button type="button" aria-label="Next day" disabled={date >= today} onClick={() => moveDay(1)}>›</button>
      </div>
      <div className="calc-mode-strip" role="group" aria-label="Open market batch"
        style={{ "--segment-count": 4, "--segment-index": index } as CSSProperties}>
        {OPEN_BATCHES.map(({ label }, i) => (
          <button key={label} aria-pressed={index === i} onClick={() => setIndex(i)}
            className={index === i ? "calc-mode-btn calc-mode-btn--active" : "calc-mode-btn"}>{label}</button>
        ))}
      </div>
      <h2>{batch.markets.map(shortName).join(" · ")}</h2>
      <p>{selected ? "Open replay · IST" : "Open"} · Top 30 DP shared by 2+ markets</p>
      <Batch key={[date, index, refresh].join("-")} markets={batch.markets} date={date} today={!selected}
        retry={() => setRefresh(value => value + 1)} />
    </section>
  )
}

function Batch({ markets, date, today, retry }: Pick<BatchRequest, "markets" | "date"> & { today: boolean; retry: () => void }) {
  const [result, setResult] = useState<BatchResult>()
  const [charts, setCharts] = useState<BatchRequest["histories"]>({})
  const feed = useLiveOpens(date, markets, today)
  useEffect(() => {
    const controller = new AbortController()
    let worker: Worker | undefined
    let timer: ReturnType<typeof setTimeout>
    function finish(value: BatchResult) {
      clearTimeout(timer)
      worker?.terminate()
      if (controller.signal.aborted) return
      setResult(value)
    }
    async function run() {
      const { histories } = await loadAnalysisHistory(false, controller.signal)
      controller.signal.throwIfAborted()
      const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, histories[name]]))
      setCharts(Object.fromEntries(markets.map(name => [name, histories[name]])))
      worker = new Worker(new URL("../lib/repeated-dp.worker.ts", import.meta.url))
      worker.onmessage = (event: MessageEvent<BatchResult>) => finish(event.data)
      worker.onerror = () => finish({ error: "Could not calculate Open rankings." })
      timer = setTimeout(() => finish({ error: "Open rankings timed out." }), 60000)
      worker.postMessage({ date, markets, histories: pool } satisfies BatchRequest)
    }
    void run().catch(error => finish({ error: error instanceof Error ? error.message : "Market history unavailable." }))
    return () => {
      controller.abort()
      clearTimeout(timer)
      worker?.terminate()
    }
  }, [markets, date])

  const ranked = result && "rows" in result ? result.rows : null
  const opens = replayOpens(date, markets, charts, ranked, feed.panels)
  return (
    <>
      {(today || charts[markets[0]]) && <ActualOpens opens={opens} ranked={!!ranked} today={today} />}
      {today && feed.stale && <p>Live updates delayed. Retrying automatically.</p>}
      {!result ? <p role="status">Checking Open rankings…</p>
        : "unavailable" in result ? <p role="status">{result.unavailable}</p>
        : "error" in result ? <div role="alert">{result.error} <button onClick={retry}>Retry</button></div>
        : <Rankings result={result} marketCount={markets.length} opens={opens} />}
    </>
  )
}

function ActualOpens({ opens, ranked, today }: { opens: ReturnType<typeof replayOpens>; ranked: boolean; today: boolean }) {
  return (
    <table aria-label="Actual Open results" className={styles.opens}>
      <thead><tr><th>Market</th><th>Actual Open</th><th>DP hit</th></tr></thead>
      <tbody aria-live="polite">{opens.map(({ market, panel, digit, hit, count }) => (
        <tr key={market} data-hit={hit}>
          <th scope="row">{shortName(market)}</th>
          <td>{panel ? `${panel}–${digit}` : today ? "Pending" : "Missing"}</td>
          <td>{!panel || !ranked ? "—" : hit ? `${count}× hit` : count
            ? <span className={styles.elsewhere}>{count}× elsewhere</span> : "No hit"}</td>
        </tr>
      ))}</tbody>
    </table>
  )
}

function Rankings({ result, marketCount, opens }: {
  result: Extract<BatchResult, { shortHistory: boolean }>
  marketCount: number
  opens: ReturnType<typeof replayOpens>
}) {
  if (!result.rows.length) return <p role="status">No patta appears in more than one market.</p>
  return (
    <>
      {result.shortHistory && <p>Replay uses less than 28 months of history. Picks may differ from the original forecast.</p>}
      <CopyPatte rows={result.rows} />
      <table aria-label="Repeated Open DP patte">
        <thead><tr><th>Patta</th><th>Markets</th><th>Count</th></tr></thead>
        <tbody>{result.rows.map(row => {
          const matches = opens.filter(open => open.panel === row.panel)
          const hits = matches.filter(open => open.hit)
          const others = matches.filter(open => !open.hit)
          return (
            <tr key={row.panel} data-all={row.markets.length === marketCount} data-hit={hits.length > 0}>
              <th scope="row">{row.panel}</th>
              <td>{row.markets.length === marketCount
                ? `All ${marketCount} markets` : row.markets.map(shortName).join(", ")}
                {hits.length > 0 && <strong>Hit in {hits.map(open => shortName(open.market)).join(", ")}</strong>}
                {others.length > 0 && <strong className={styles.elsewhere}>
                  Opened in {others.map(open => shortName(open.market)).join(", ")} outside this list
                </strong>}
              </td>
              <td>{row.markets.length}×</td>
            </tr>
          )
        })}</tbody>
      </table>
    </>
  )
}

function CopyPatte({ rows }: { rows: ReturnType<typeof repeatedDp> }) {
  const [feedback, setFeedback] = useState<{ copied: string } | { manual: string } | null>(null)
  const counts = [...new Set(rows.map(row => row.markets.length))].sort((a, b) => a - b)

  useEffect(() => {
    if (!feedback || !("copied" in feedback)) return
    const timer = setTimeout(() => setFeedback(null), 2000)
    return () => clearTimeout(timer)
  }, [feedback])

  async function copy(count: number | null, label: string) {
    const matches = count === null ? rows : rows.filter(row => row.markets.length === count)
    let text = matches.map(row => row.panel).join(" ")
    try {
      text = formatBetForCopy(text)
      await navigator.clipboard.writeText(text)
      setFeedback({ copied: label })
    } catch {
      setFeedback({ manual: text })
    }
  }

  return (
    <div className={styles.copy} role="group" aria-label="Copy repeated DP patte">
      {[...counts, null].map(count => {
        const label = count === null ? "Copy all" : `Copy ${count}×`
        const copied = feedback && "copied" in feedback && feedback.copied === label
        return (
          <button key={label} type="button" aria-label={label} onClick={() => copy(count, label)}>
            <span aria-live="polite">{copied ? "Copied" : label}</span>
          </button>
        )
      })}
      {feedback && "manual" in feedback && (
        <label role="alert">
          Copy unavailable. Select the patte below to copy manually.
          <textarea readOnly value={feedback.manual} onFocus={event => event.currentTarget.select()} />
        </label>
      )}
    </div>
  )
}
