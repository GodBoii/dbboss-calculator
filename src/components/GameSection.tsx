"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { DAY_MARKETS, NIGHT_MARKETS } from "@/lib/analysis-markets"
import {
  AVOID_TWO_PANEL_COUNT, buildAvoidTwoPattiSlips, DEFAULT_AVOID_TWO_BOOKIES, getAvoidTwoPattiStake, MIN_AVOID_TWO_AMOUNT,
} from "@/lib/avoid-two-dp-patte"
import {
  buildPattiSlips, DEFAULT_PATTI_BOOKIES, getPattiStake, MAX_PATTI_BOOKIES, MIN_PATTI_AMOUNT,
} from "@/lib/lossless-patti"
import type { MarketSide } from "@/lib/market-schedule"
import { hasPattiDrawClosed, loadPattiForecast } from "@/lib/patti-forecast"
import { formatPattiSlip, MAX_PATTI_AMOUNT, type PattiSlip } from "@/lib/patti-slips"
import styles from "./GameSection.module.css"

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 })
const netRupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", signDisplay: "exceptZero", minimumFractionDigits: 2 })

type Forecast = Awaited<ReturnType<typeof loadPattiForecast>>
type ForecastState = Forecast | { kind: "error"; message: string }
type Game = "lossless-patti" | "avoid-two-dp-patte"

export default function GameSection() {
  const [game, setGame] = useState<Game | "">("")
  const [market, setMarket] = useState("")
  const [side, setSide] = useState<MarketSide | "">("")
  const [refresh, setRefresh] = useState(0)

  return (
    <section className={styles.game} aria-labelledby="game-title">
      <div className={styles.card}>
        <h1 id="game-title">Game</h1>
        <div className={styles.field}>
          <label htmlFor="game-name">Game name</label>
          <select id="game-name" value={game} onChange={event => {
            const value = event.currentTarget.value
            setGame(value === "lossless-patti" || value === "avoid-two-dp-patte" ? value : "")
          }}>
            <option value="">Select a game</option>
            <option value="lossless-patti">Lossless Patti Game</option>
            <option value="avoid-two-dp-patte">Avoid 2 in DP Patte</option>
          </select>
        </div>
        {game && (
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
      {game && market && side && (
        <PattiGame key={game} game={game} market={market} side={side} refresh={refresh} onRefresh={() => setRefresh(value => value + 1)} />
      )}
    </section>
  )
}

function PattiGame({ game, market, side, refresh, onRefresh }: {
  game: Game; market: string; side: MarketSide; refresh: number; onRefresh: () => void
}) {
  const [amount, setAmount] = useState("")
  const [bookies, setBookies] = useState(String(game === "avoid-two-dp-patte" ? DEFAULT_AVOID_TWO_BOOKIES : DEFAULT_PATTI_BOOKIES))
  return (
    <PattiDraw key={JSON.stringify([market, side, refresh])} game={game} market={market} side={side}
      amount={amount} bookies={bookies} setAmount={setAmount} setBookies={setBookies} onRefresh={onRefresh} />
  )
}

function PattiDraw({ game, market, side, amount, bookies, setAmount, setBookies, onRefresh }: {
  game: Game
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
  const avoidTwo = game === "avoid-two-dp-patte"
  const requestedAmount = Number(amount)
  const losslessStake = avoidTwo ? null : getPattiStake(requestedAmount)
  const avoidStake = avoidTwo ? getAvoidTwoPattiStake(requestedAmount) : null
  const total = losslessStake?.total ?? avoidStake?.total
  const minimumAmount = avoidTwo ? MIN_AVOID_TWO_AMOUNT : MIN_PATTI_AMOUNT
  const panelCount = avoidTwo ? AVOID_TWO_PANEL_COUNT : MAX_PATTI_BOOKIES
  const bookieCount = Number(bookies)
  const validBookieCount = Number.isInteger(bookieCount) && bookieCount >= 1 && bookieCount <= panelCount

  useEffect(() => {
    const controller = new AbortController()
    void loadPattiForecast(market, side, avoidTwo ? "avoid-two" : "top-five", controller.signal).then(
      result => { if (!controller.signal.aborted) setState(result) },
      error => {
        if (!controller.signal.aborted) {
          setState({ kind: "error", message: error instanceof Error ? error.message : "Draw analysis is unavailable." })
        }
      },
    )
    return () => controller.abort()
  }, [market, side, avoidTwo])

  useEffect(() => {
    if (state?.kind !== "waiting") return
    const check = () => { if (!document.hidden) onRefresh() }
    const timer = window.setInterval(check, 60_000)
    document.addEventListener("visibilitychange", check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", check)
    }
  }, [state, onRefresh])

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
    if (!forecast || total === undefined || !validBookieCount) return
    if (hasPattiDrawClosed(forecast.closesAt)) {
      onRefresh()
      return
    }
    if (avoidStake && forecast.selection === "avoid-two") setSlips(buildAvoidTwoPattiSlips(avoidStake, forecast.avoidDigits, bookieCount))
    else if (losslessStake && forecast.selection === "top-five") setSlips(buildPattiSlips(losslessStake, forecast.topFive, bookieCount))
    else return
    setCopyStatus("")
    setShowGenerated(true)
  }

  function clearSlips() {
    setSlips([])
    setCopyStatus("")
    setShowGenerated(false)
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
            <input type="number" inputMode="numeric" min={minimumAmount} max={MAX_PATTI_AMOUNT}
              step="1" value={amount} placeholder={avoidTwo ? "7400" : "33300"} required aria-describedby="patti-amount-note"
              onChange={event => { setAmount(event.currentTarget.value); clearSlips() }} />
          </label>
          <label className={styles.field}>
            Number of bookies
            <input type="number" inputMode="numeric" min="1" max={panelCount}
              step="1" value={bookies} required
              onChange={event => { setBookies(event.currentTarget.value); clearSlips() }} />
          </label>
        </div>
        <p id="patti-amount-note" className={styles.note}>{avoidTwo
          ? `Minimum ${rupees.format(minimumAmount)} · ₹5 multiples per panel`
          : `Minimum ${rupees.format(minimumAmount)}. Every panel stake is a multiple of ₹5.`}</p>
        <div className={styles.analysis} aria-live="polite">
          {state === null && <p>Analyzing {market} {label}…</p>}
          {state?.kind === "error" && <p>{state.message}</p>}
          {state?.kind === "waiting" && <p>{market} Close · {state.date}<br />{state.finished
            ? "The previous Close draw has ended. Waiting for this draw’s Open result."
            : avoidTwo
            ? "Waiting for Open result."
            : "Waiting for the published Open panel to calculate Jodi-adjusted Close."}</p>}
          {forecast && (
            <>
              <p><strong>{market} {label}</strong> · {forecast.date}</p>
              {forecast.knownOpenPanel && <p className={styles.note}>{avoidTwo
                ? `Adjusted from Open ${forecast.knownOpenPanel}`
                : `Jodi-adjusted Close · Open panel ${forecast.knownOpenPanel}`}</p>}
              {forecast.selection === "avoid-two" && <div className={styles.digits} role="group" aria-label="Predicted DP avoid digits">
                <p className={styles.note}>Avoid digits</p>
                {forecast.avoidDigits.map(digit => <span key={digit}>{digit}</span>)}
              </div>}
              {forecast.topFive && <div className={styles.digits} role="group" aria-label="Ranked Top-5 Suttas">
                {avoidTwo && <p className={styles.note}>Top 5</p>}
                {forecast.topFive.map(digit => <span key={digit}>{digit}</span>)}
              </div>}
            </>
          )}
          {state && <button type="button" className={styles.secondary} onClick={onRefresh}>
            {state.kind === "waiting" ? "Check Open result" : forecast ? (avoidTwo ? "Refresh analysis" : "Refresh ranking") : "Retry analysis"}
          </button>}
        </div>
        {total !== undefined && (
          <div className={styles.preview}>
            <div>
              <span className={styles.note}>Actual stake</span>
              <strong>{rupees.format(total)}</strong>
              {avoidStake && <span className={styles.note}>{rupees.format(avoidStake.sp)} per SP · {rupees.format(avoidStake.dp)} per DP</span>}
            </div>
            {total !== requestedAmount && <span className={styles.note}>
              {rupees.format(Math.abs(total - requestedAmount))} {total > requestedAmount ? "above" : "below"} entered amount
            </span>}
          </div>
        )}
        <button type="submit" className={styles.primary} disabled={!forecast || total === undefined || (avoidTwo && !validBookieCount)}>Generate slips</button>
      </form>
      {(losslessStake || avoidStake) && <section className={styles.card} aria-labelledby="patti-payout-title">
        <h2 id="patti-payout-title">Net payout by outcome</h2>
        <p className={styles.note}>SP 150× · DP 300× · Commission credited on total stake.</p>
        <table className={styles.payouts}>
          <thead><tr><th scope="col">Outcome</th><th scope="col">10%</th><th scope="col">8%</th></tr></thead>
          <tbody>
            {losslessStake && <>
              <tr><th scope="row">Top-5 SP</th>{losslessStake.outcomes.map(row => <td key={row.commission}>{netRupees.format(row.topSp / 100)}</td>)}</tr>
              <tr><th scope="row">Other SP or any DP</th>{losslessStake.outcomes.map(row => <td key={row.commission}>{netRupees.format(row.otherPanel / 100)}</td>)}</tr>
            </>}
            {avoidStake?.outcomes.map(row => <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{netRupees.format(row.tenPercent / 100)}</td>
              <td>{netRupees.format(row.eightPercent / 100)}</td>
            </tr>)}
          </tbody>
        </table>
        <p className={styles.note}>{avoidTwo
          ? "120 SP · 56 DP"
          : "Covers all 120 SP and 90 DP panels. The break-even floor applies at 10% commission for covered outcomes."}</p>
      </section>}
      {slips.length > 0 && <section className={styles.card} aria-labelledby="patti-slips-title">
        <div className={styles.slipHeading}>
          <div><h2 id="patti-slips-title" className={styles.slipsTitle} ref={slipsHeading} tabIndex={-1}>Bookie slips</h2><p className={styles.note}>{panelCount} panels · {slips.length} bookies</p></div>
          <button type="button" className={styles.secondary} onClick={() => void copySlips(slips)}>Copy all</button>
        </div>
        <div className={styles.slips}>
          {slips.map(slip => <details key={slip.number} className={styles.slip}>
            <summary><strong>Bookie {slip.number}</strong><span>{slip.panelCount} panels · {rupees.format(slip.total)}</span></summary>
            <div className={styles.slipBody}>
              {slip.lines.map(line => <div key={`${line.kind}-${line.stake}`}>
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
