"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { DAY_MARKETS, NIGHT_MARKETS } from "@/lib/analysis-markets"
import {
  buildPattiSlips, DEFAULT_PATTI_BOOKIES, formatPattiSlip, getPattiStake, MAX_PATTI_AMOUNT,
  MAX_PATTI_BOOKIES, MIN_PATTI_AMOUNT, type PattiSlip,
} from "@/lib/lossless-patti"
import type { MarketSide } from "@/lib/market-schedule"
import { hasPattiDrawClosed, loadPattiForecast } from "@/lib/patti-forecast"
import styles from "./GameSection.module.css"

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 })
const netRupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", signDisplay: "exceptZero", minimumFractionDigits: 2 })

type Forecast = Awaited<ReturnType<typeof loadPattiForecast>>
type ForecastState = Forecast | { kind: "error"; message: string }

export default function GameSection() {
  const [game, setGame] = useState("")
  const [market, setMarket] = useState("")
  const [side, setSide] = useState<MarketSide | "">("")
  const [refresh, setRefresh] = useState(0)

  return (
    <section className={styles.game} aria-labelledby="game-title">
      <div className={styles.card}>
        <h1 id="game-title">Game</h1>
        <div className={styles.field}>
          <label htmlFor="game-name">Game name</label>
          <select id="game-name" value={game} onChange={event => setGame(event.currentTarget.value)}>
            <option value="">Select a game</option>
            <option value="lossless-patti">Lossless Patti Game</option>
          </select>
        </div>
        {game === "lossless-patti" && (
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor="game-market">Market</label>
              <select id="game-market" value={market} onChange={event => setMarket(event.currentTarget.value)}>
                <option value="">Select a market</option>
                <optgroup label="Day">{DAY_MARKETS.map(name => <option key={name}>{name}</option>)}</optgroup>
                <optgroup label="Night">{NIGHT_MARKETS.map(name => <option key={name}>{name}</option>)}</optgroup>
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor="game-side">Open or Close</label>
              <select id="game-side" value={side} disabled={!market} onChange={event => {
                const value = event.currentTarget.value
                setSide(value === "open" || value === "close" ? value : "")
              }}>
                <option value="">Select a side</option>
                <option value="open">Open</option>
                <option value="close">Close</option>
              </select>
            </div>
          </div>
        )}
      </div>
      {game === "lossless-patti" && market && side && (
        <PattiGame market={market} side={side} refresh={refresh} onRefresh={() => setRefresh(value => value + 1)} />
      )}
    </section>
  )
}

function PattiGame({ market, side, refresh, onRefresh }: { market: string; side: MarketSide; refresh: number; onRefresh: () => void }) {
  const [amount, setAmount] = useState("")
  const [bookies, setBookies] = useState(String(DEFAULT_PATTI_BOOKIES))
  return (
    <PattiDraw key={JSON.stringify([market, side, refresh])} market={market} side={side}
      amount={amount} bookies={bookies} setAmount={setAmount} setBookies={setBookies} onRefresh={onRefresh} />
  )
}

function PattiDraw({ market, side, amount, bookies, setAmount, setBookies, onRefresh }: {
  market: string; side: MarketSide; amount: string; bookies: string
  setAmount: (value: string) => void; setBookies: (value: string) => void; onRefresh: () => void
}) {
  const [state, setState] = useState<ForecastState | null>(null)
  const [slips, setSlips] = useState<PattiSlip[]>([])
  const [showGenerated, setShowGenerated] = useState(false)
  const [copyStatus, setCopyStatus] = useState("")
  const slipsHeading = useRef<HTMLHeadingElement>(null)
  const showToast = showGenerated && slips.length > 0
  const forecast = state?.kind === "ready" ? state : null
  const label = side === "open" ? "Open" : "Close"
  const stake = getPattiStake(Number(amount))
  const bookieCount = Number(bookies)

  useEffect(() => {
    const controller = new AbortController()
    void loadPattiForecast(market, side, controller.signal).then(
      result => { if (!controller.signal.aborted) setState(result) },
      error => {
        if (!controller.signal.aborted) {
          setState({ kind: "error", message: error instanceof Error ? error.message : "Top-5 analysis is unavailable." })
        }
      },
    )
    return () => controller.abort()
  }, [market, side])

  useEffect(() => {
    if (!forecast) return
    const timer = window.setTimeout(onRefresh, Math.max(0, forecast.closesAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [forecast, onRefresh])

  useEffect(() => {
    if (slips.length === 0 || !slipsHeading.current) return
    const heading = slipsHeading.current
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    heading.focus({ preventScroll: true })
    heading.scrollIntoView({ block: "start", behavior: reduceMotion ? "instant" : "smooth" })
    const timer = window.setTimeout(() => setShowGenerated(false), 3_500)
    return () => window.clearTimeout(timer)
  }, [slips])

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!stake || !forecast || !Number.isInteger(bookieCount) || bookieCount < 1 || bookieCount > MAX_PATTI_BOOKIES) return
    if (hasPattiDrawClosed(forecast.closesAt)) {
      onRefresh()
      return
    }
    setCopyStatus("")
    setSlips(buildPattiSlips(stake, forecast.digits, bookieCount))
    setShowGenerated(true)
  }

  async function copySlips(selection: PattiSlip[]) {
    if (!forecast || hasPattiDrawClosed(forecast.closesAt)) {
      onRefresh()
      return
    }
    try {
      await navigator.clipboard.writeText(selection.map(slip => formatPattiSlip(slip, market, label, forecast.date)).join("\n\n"))
      setCopyStatus(selection.length === 1 ? `Bookie ${selection[0].number} slip copied.` : "All slips copied.")
    } catch {
      setCopyStatus("Copy failed. You can select and copy the slip text.")
    }
  }

  return (
    <>
      <form className={styles.card} onSubmit={generate}>
        <div className={styles.fields}>
          <label className={styles.field}>
            Amount (₹)
            <input type="number" inputMode="numeric" min={MIN_PATTI_AMOUNT} max={MAX_PATTI_AMOUNT}
              step="1" value={amount} placeholder="33300" required aria-describedby="patti-amount-note"
              onChange={event => { setAmount(event.currentTarget.value); setSlips([]); setCopyStatus("") }} />
          </label>
          <label className={styles.field}>
            Number of bookies
            <input type="number" inputMode="numeric" min="1" max={MAX_PATTI_BOOKIES}
              step="1" value={bookies} required
              onChange={event => { setBookies(event.currentTarget.value); setSlips([]); setCopyStatus("") }} />
          </label>
        </div>
        <p id="patti-amount-note" className={styles.note}>Minimum {rupees.format(MIN_PATTI_AMOUNT)}. Every panel stake is a multiple of ₹5.</p>
        <div className={styles.analysis} aria-live="polite">
          {state === null && <p>Analyzing {market} {label}…</p>}
          {state?.kind === "error" && <p>{state.message}</p>}
          {state?.kind === "waiting" && <p>{market} Close · {state.date}<br />Waiting for the published Open panel to calculate Jodi-adjusted Close.</p>}
          {forecast && (
            <>
              <p><strong>{market} {label}</strong> · {forecast.date}</p>
              {forecast.knownOpenPanel && <p className={styles.note}>Jodi-adjusted Close · Open panel {forecast.knownOpenPanel}</p>}
              <div className={styles.digits} role="group" aria-label="Ranked Top-5 Suttas">
                {forecast.digits.map(digit => <span key={digit}>{digit}</span>)}
              </div>
            </>
          )}
          {state && <button type="button" className={styles.secondary} onClick={onRefresh}>
            {state.kind === "waiting" ? "Check Open result" : forecast ? "Refresh ranking" : "Retry analysis"}
          </button>}
        </div>
        {stake && (
          <div className={styles.preview}>
            <div>
              <span className={styles.note}>Actual stake</span>
              <strong>{rupees.format(stake.total)}</strong>
            </div>
            {stake.total !== Number(amount) && <span className={styles.note}>
              {rupees.format(Math.abs(stake.total - Number(amount)))} {stake.total > Number(amount) ? "above" : "below"} entered amount
            </span>}
          </div>
        )}
        <button type="submit" className={styles.primary} disabled={!forecast || !stake}>Generate slips</button>
      </form>
      {stake && <section className={styles.card} aria-labelledby="patti-payout-title">
        <h2 id="patti-payout-title">Net payout by outcome</h2>
        <p className={styles.note}>SP 150× · DP 300× · Commission credited on total stake.</p>
        <table className={styles.payouts}>
          <thead><tr><th scope="col">Outcome</th><th scope="col">10%</th><th scope="col">8%</th></tr></thead>
          <tbody>
            <tr><th scope="row">Top-5 SP</th>{stake.outcomes.map(row => <td key={row.commission}>{netRupees.format(row.topSp / 100)}</td>)}</tr>
            <tr><th scope="row">Other SP or any DP</th>{stake.outcomes.map(row => <td key={row.commission}>{netRupees.format(row.otherPanel / 100)}</td>)}</tr>
          </tbody>
        </table>
        <p className={styles.note}>Covers all 120 SP and 90 DP panels. The break-even floor applies at 10% commission for covered outcomes.</p>
      </section>}
      {slips.length > 0 && <section className={styles.card} aria-labelledby="patti-slips-title">
        <div className={styles.slipHeading}>
          <div><h2 id="patti-slips-title" className={styles.slipsTitle} ref={slipsHeading} tabIndex={-1}>Bookie slips</h2><p className={styles.note}>210 panels · {slips.length} bookies</p></div>
          <button type="button" className={styles.secondary} onClick={() => void copySlips(slips)}>Copy all</button>
        </div>
        <div className={styles.slips}>
          {slips.map(slip => <details key={slip.number} className={styles.slip}>
            <summary><strong>Bookie {slip.number}</strong><span>{slip.panelCount} panels · {rupees.format(slip.total)}</span></summary>
            <div className={styles.slipBody}>
              {slip.lines.map(line => <div key={line.stake}>
                <strong>{line.kind} @ {rupees.format(line.stake)} × {line.panels.length}</strong>
                <p className={styles.panelNumbers}>{line.panels.join("-")}</p>
              </div>)}
              <button type="button" className={styles.secondary} onClick={() => void copySlips([slip])}>Copy Bookie {slip.number}</button>
            </div>
          </details>)}
        </div>
        {copyStatus && <div className={styles.copyStatus} role="status">{copyStatus}</div>}
      </section>}
      <div className={`${styles.toast} ${showToast ? styles.toastOpen : ""}`} aria-hidden="true">Slips generated</div>
      <div className="sr-only" role="status">{showToast ? "Slips generated" : ""}</div>
    </>
  )
}
