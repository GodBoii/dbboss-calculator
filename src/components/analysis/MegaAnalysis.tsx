import { memo, useEffect, useRef, useState } from "react"
import { loadAnalysisHistory } from "@/lib/analysis-history"
import { DAY_MARKETS, NIGHT_MARKETS } from "@/lib/analysis-markets"
import { formatBetForCopy } from "@/lib/bet-copy-format"
import type { MegaReport } from "@/lib/mega-analysis"
import type { MegaEvent, MegaRequest } from "@/lib/mega-analysis.worker"
import styles from "./MegaAnalysis.module.css"

const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]
type PickRow = MegaReport["results"][number]
const labels = { Sutta: "Top 5 Sutta", Panels: "Top 10 panels", Come: "2 to come", Avoid: "2 to avoid",
  SP: "SP 30", DP: "DP 20", Type: "Panel type", Jodi: "Jodi 25", Shortlist: "Top 40 panels" }
type State = "idle" | "syncing" | "running" | "cancelled" | "finished" | "error"

function conflicts({ results }: MegaReport) {
  return results.flatMap(row => {
    if (row.metric !== "Come") return []
    const avoid = results.find(other => other.phase === row.phase && other.metric === "Avoid")
    const common = row.picks.filter(digit => avoid?.picks.includes(digit))
    return common.length ? [`${row.phase} · Both Come and Avoid include ${common.join(" and ")}.`] : []
  })
}

function reportText(report: MegaReport) {
  const heading = `${report.market} · ${report.target}${report.declared ? " · Open " + report.declared : ""}`
  const lines = report.results.map(({ phase, metric, score, version, picks, onlyV2 }) => {
    const label = `${phase} · ${labels[metric]}`
    if (!version) return label + " — No matching draws"
    const scores = onlyV2 ? `V2 only ${score.v2}/${score.total}`
      : `V1 ${score.v1}/${score.total}, V2 ${score.v2}/${score.total}${score.v1 === score.v2 ? " · tie" : ""}`
    return `${label} · ${version} (${scores})\n${picks.join(" ")}`
  })
  return [heading, `Backtest ${report.start} – ${report.end}`, ...conflicts(report), ...lines].join("\n")
}

function Copy({ label, value, caption = "Copy" }: { label: string; value: () => string; caption?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "blocked">("idle")
  useEffect(() => {
    if (status === "idle") return
    const timer = window.setTimeout(() => setStatus("idle"), 2200)
    return () => window.clearTimeout(timer)
  }, [status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value())
      setStatus("copied")
    } catch {
      setStatus("blocked")
    }
  }
  return <button type="button" className={styles.copy} aria-label={label} onClick={() => void copy()}>
    <span aria-live="polite">{status === "copied" ? "Copied" : status === "blocked" ? "Copy failed" : caption}</span>
  </button>
}

function Picks({ row, market }: { row: PickRow; market: string }) {
  const { score, version, picks, metric } = row
  return (
    <div>
      <div className={styles.label}>{labels[metric]}{version && <b>{version}{row.onlyV2 ? " only" : score.v1 === score.v2 && " · tie"}</b>}</div>
      {version ? <>
        <strong>{picks.join(" ")}</strong>
        <small>
          {!row.onlyV2 && <span className={version === "V1" ? styles.chosen : undefined}>V1 {score.v1}/{score.total}</span>}
          <span className={version === "V2" ? styles.chosen : undefined}>V2 {score.v2}/{score.total}</span>
        </small>
        <Copy label={`Copy ${market} ${row.phase} ${labels[metric]}`} value={() => formatBetForCopy(picks.join(" "))} />
      </> : <small>No matching draws</small>}
    </div>
  )
}

const MarketReport = memo(function MarketReport({ report }: { report: MegaReport }) {
  const { results, market, target, declared } = report
  function pair(metric: PickRow["metric"]) {
    return <div className={styles.row}>{results.filter(row => row.metric === metric && row.phase !== "Jodi Close")
      .map(row => <Picks market={market} key={row.phase} row={row} />)}</div>
  }
  return (
    <article className="glass-panel">
      <div className={styles.heading}><h3>{market}</h3><small>Draw {target}</small></div>
      <p>Backtest {report.start} – {report.end}</p>
      {conflicts(report).map(message => <p className={styles.conflict} key={message}>{message}</p>)}
      <Copy label={`Copy ${market} report`} caption="Copy market report" value={() => reportText(report)} />
      {declared && <>
        <h4>Jodi Close · Open {declared}</h4>
        <div className={styles.row}>{results.filter(row => row.phase === "Jodi Close" && ["Sutta", "Panels", "Come", "Avoid"].includes(row.metric))
          .map(row => <Picks market={market} key={row.metric} row={row} />)}</div>
        <details>
          <summary>Jodi Close type, SP, DP and Top 40</summary>
          <div className={styles.row}>{results.filter(row => row.phase === "Jodi Close" && ["Type", "SP", "DP", "Shortlist"].includes(row.metric))
            .map(row => <Picks market={market} key={row.metric} row={row} />)}</div>
        </details>
      </>}
      <div className={styles.row}><h4>Open</h4><h4>Close · pre-Open</h4></div>
      {pair("Sutta")}
      {pair("Panels")}
      {pair("Come")}
      {pair("Avoid")}
      {pair("Type")}
      <details>
        <summary>SP, DP, Jodi and V2 picks</summary>
        {pair("SP")}
        {pair("DP")}
        <div className={styles.row + " " + styles.wide}>{results.filter(row => row.phase === "Grid")
          .map(row => <Picks market={market} key={row.metric} row={row} />)}</div>
        {pair("Shortlist")}
      </details>
    </article>
  )
})

export function MegaAnalysis() {
  const [state, setState] = useState<State>("idle")
  const [events, setEvents] = useState<Record<string, MegaEvent>>({})
  const [notice, setNotice] = useState("")
  const [query, setQuery] = useState("")
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])

  async function run() {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    const { signal } = controller
    const now = new Date()
    setState("syncing")
    setEvents({})
    setNotice("")
    function fail(message: string) {
      if (signal.aborted) return
      controller.abort()
      setState("error")
      setNotice(message)
    }
    try {
      const snapshot = await loadAnalysisHistory(false, signal, undefined, now, "all")
      if (signal.aborted) return
      setNotice(snapshot.notice)
      setState("running")
      const ready = markets.filter(name => !snapshot.unavailable[name])
      let remaining = ready.length
      function update(event: MegaEvent) {
        if (!signal.aborted) setEvents(prev => ({ ...prev, [event.market]: event }))
      }
      for (const [market, message] of Object.entries(snapshot.unavailable)) update({ kind: "failed", market, message })
      if (!remaining) {
        setState("finished")
        return
      }
      // Each worker holds its own chart copy. Leave room for the UI and other tabs.
      const memory = "deviceMemory" in navigator && typeof navigator.deviceMemory === "number"
        ? navigator.deviceMemory : undefined
      const limit = memory === undefined ? 2 : memory <= 2 ? 1 : memory <= 4 ? 2 : 4
      const count = Math.min(remaining, limit, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
      let next = 0
      for (let i = 0; i < count; i++) {
        let worker: Worker
        try {
          worker = new Worker(new URL("../../lib/mega-analysis.worker.ts", import.meta.url))
        } catch (error) {
          if (i === 0) throw error
          break // Existing workers can drain the queue.
        }
        signal.addEventListener("abort", () => worker.terminate(), { once: true })
        worker.onerror = () => fail("The analysis worker stopped. Reload the app and try again.")
        worker.onmessage = ({ data }: MessageEvent<MegaEvent>) => {
          if (signal.aborted) return
          update(data)
          if (data.kind === "progress") return
          if (--remaining === 0) {
            setState("finished")
            controller.abort()
          } else if (next < ready.length) {
            worker.postMessage(ready[next++])
          } else {
            worker.terminate()
          }
        }
        worker.postMessage({ markets: [ready[next++]],
          histories: snapshot.histories, asOf: now.getTime() } satisfies MegaRequest)
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : "Could not start Mega Analysis.")
    }
  }

  const busy = state === "running" || state === "syncing"
  const entries = Object.values(events)
  const finished = entries.filter(e => e.kind !== "progress").length
  const failures = entries.filter(e => e.kind === "failed").length
  const shown = markets.filter(name => name.toLowerCase().includes(query.trim().toLowerCase()))
  const reports = shown.flatMap(name => {
    const event = events[name]
    return event?.kind === "report" ? [event.report] : []
  })
  return (
    <div className={styles.desk}>
      <div className="glass-panel">
        <div className={styles.heading}><h2 className="section-title">Mega Analysis</h2><small>{markets.length} markets · 28 days</small></div>
        <p>Each pick list uses the version with more hits on the same completed draws. The first run can take several minutes on this device.</p>
        <details>
          <summary>How the scores work</summary>
          <p>Each draw uses earlier charts only. The window covers the 28 calendar days before the target draw in India. Jodi Close adds the published Open panel. Ties use V2.</p>
          <p>Both digits must appear for Come, and neither may appear for Avoid. Independent winners can overlap. SP and DP count only matching panel types. The Jodi grid is scored separately.</p>
          <p>V2-only lists show their own score.</p>
          <p>Scores show hits over eligible draws. Past results do not guarantee future hits.</p>
        </details>
        {busy ? <button className="refresh-btn" onClick={() => { current.current?.abort(); setState("cancelled") }}>Cancel analysis</button>
          : <button className="analyze-btn" onClick={() => void run()}>{state === "idle" ? "Analyze all markets" : "Run again"}</button>}
        {state === "running" && <progress aria-label="Markets checked" max={markets.length} value={finished} />}
        <p role="status">{state === "syncing" ? "Checking market charts…" : state !== "idle" &&
          <>{state === "cancelled" && "Cancelled · "}{finished} of {markets.length} checked{failures > 0 && ` · ${failures} unavailable`}</>}</p>
        {state === "running" && entries.map(e => e.kind === "progress" && <p key={e.market}>{e.market} · {e.done}/{e.total} draws</p>)}
        {notice && <p role={state === "error" ? "alert" : undefined}>{notice}</p>}
        {entries.length > 0 && <input type="search" aria-label="Filter markets" placeholder="Filter markets" value={query} onChange={e => setQuery(e.target.value)} />}
        {reports.length > 0 && <Copy label="Copy visible market reports" caption={`Copy results (${reports.length})`}
          value={() => reports.map(reportText).join("\n\n")} />}
        {!shown.length && <p>No matching markets.</p>}
        {shown.length > 0 && busy && query && shown.every(name => !events[name] || events[name].kind === "progress") && <p>Waiting for matching results…</p>}
      </div>
      {shown.map(name => {
        const event = events[name]
        if (!event || event.kind === "progress") return null
        return event.kind === "report" ? <MarketReport key={name} report={event.report} />
          : <article className="glass-panel" key={name}><h3>{name}</h3><p role="alert">{event.message}</p></article>
      })}
    </div>
  )
}
