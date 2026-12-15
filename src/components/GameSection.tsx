"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { DAY_MARKETS, NIGHT_MARKETS } from "@/lib/analysis-markets"
import { getAvoidTwoPattiStake, MIN_AVOID_TWO_AMOUNT } from "@/lib/avoid-two-dp-patte"
import { FULL_BOOST_MIN, getPattiStake, MIN_PATTI_AMOUNT, SP_BOOST_MIN } from "@/lib/lossless-patti"
import { getOneShotStake, ONE_SHOT_COUNT, ONE_SHOT_MAX, ONE_SHOT_UNIT } from "@/lib/one-shot"
import type { MarketSide } from "@/lib/market-schedule"
import { hasPattiDrawClosed, loadPattiForecast } from "@/lib/patti-forecast"
import { buildPattiSlipsFromGroups, formatPattiSlip, MAX_PATTI_AMOUNT, type PattiSlip } from "@/lib/patti-slips"
import styles from "./GameSection.module.css"

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 })
const netRupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", signDisplay: "exceptZero", minimumFractionDigits: 2 })

type Forecast = Awaited<ReturnType<typeof loadPattiForecast>>
type ForecastState = Forecast | { kind: "error"; message: string }
const games = {
  "lossless-patti": { selection: "top-five", name: "Lossless Patti Game", minimum: MIN_PATTI_AMOUNT, example: MIN_PATTI_AMOUNT, count: 210, bookies: 5 },
  "avoid-two-dp-patte": { selection: "avoid-two", name: "Avoid 2 in DP Patte", minimum: MIN_AVOID_TWO_AMOUNT, example: 8140, count: 176, bookies: 4 },
  "one-shot-16": { selection: "one-shot", name: "One Shot 16", minimum: ONE_SHOT_UNIT, example: 160, count: ONE_SHOT_COUNT, bookies: 1 },
} as const
type Game = keyof typeof games

function isGame(value: string): value is Game {
  return Object.hasOwn(games, value)
}

function planFor(draw: Extract<Forecast, { kind: "ready" }>, amount: number) {
  switch (draw.selection) {
    case "top-five": return getPattiStake(amount, draw.topFive)
    case "avoid-two": return getAvoidTwoPattiStake(amount, draw.topFive, draw.avoidDigits)
    case "one-shot": return getOneShotStake(amount, draw.panels)
  }
}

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
            setGame(isGame(value) ? value : "")
          }}>
            <option value="">Select a game</option>
            {Object.entries(games).map(([id, config]) => <option key={id} value={id}>{config.name}</option>)}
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
  const [bookies, setBookies] = useState(String(games[game].bookies))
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
  const { selection, minimum: minimumAmount, example, count: panelCount } = games[game]
  const avoidTwo = selection === "avoid-two"
  const oneShot = selection === "one-shot"
  const requestedAmount = Number(amount)
  const plan = forecast ? planFor(forecast, requestedAmount) : null
  const total = plan?.total
  const bookieCount = Number(bookies)
  const validBookieCount = Number.isInteger(bookieCount) && bookieCount >= 1 && bookieCount <= panelCount

  useEffect(() => {
    const controller = new AbortController()
    void loadPattiForecast(market, side, selection, controller.signal).then(
      result => { if (!controller.signal.aborted) setState(result) },
      error => {
        if (!controller.signal.aborted) {
          setState({ kind: "error", message: error instanceof Error ? error.message : "Draw analysis is unavailable." })
        }
      },
    )
    return () => controller.abort()
  }, [market, side, selection])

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
    if (!forecast || !plan || !validBookieCount) return
    if (hasPattiDrawClosed(forecast.closesAt)) {
      onRefresh()
      return
    }
    setSlips(buildPattiSlipsFromGroups(plan.groups, bookieCount))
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
            <input type="number" inputMode="numeric" min={minimumAmount} max={oneShot ? ONE_SHOT_MAX : MAX_PATTI_AMOUNT}
              step="1" value={amount} placeholder={String(example)} required aria-describedby="patti-amount-note"
              onChange={event => { setAmount(event.currentTarget.value); clearSlips() }} />
          </label>
          <label className={styles.field}>
            Number of bookies
            <input type="number" inputMode="numeric" min="1" max={panelCount}
              step="1" value={bookies} required
              onChange={event => { setBookies(event.currentTarget.value); clearSlips() }} />
          </label>
        </div>
        <p id="patti-amount-note" className={styles.note}>
          V2 · {panelCount} panels · ₹5 steps per panel. {avoidTwo
            ? "One set costs ₹8,105–₹8,175 depending on retained DPs."
            : `Minimum ${rupees.format(minimumAmount)}.`} Amount rounds to the nearest stake in its tier.
          {selection === "top-five" && <> Top 5 boosts start at {rupees.format(SP_BOOST_MIN)} for SP and {rupees.format(FULL_BOOST_MIN)} for both SP and DP.</>}
        </p>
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
              {forecast.selection === "one-shot" ? <>
                <p>Top 6 · {forecast.six.join(" ")}</p>
                <p>Common · {forecast.common.join(" ")} · Cut · {forecast.cut.join(" ")}</p>
                {forecast.panels.length < ONE_SHOT_COUNT
                  ? <p role="status">Skip this draw. Only {forecast.panels.length} of 16 SP panels qualify.</p>
                  : <p className={styles.panelNumbers}>{forecast.panels.join("-")}</p>}
              </> : <div className={styles.digits} role="group" aria-label="Ranked Top-5 Suttas">
                <p className={styles.note}>Top 5</p>
                {forecast.topFive.map(digit => <span key={digit}>{digit}</span>)}
              </div>}
            </>
          )}
          {state && <button type="button" className={styles.secondary} onClick={onRefresh}>
            {state.kind === "waiting" ? "Check Open result" : forecast ? (avoidTwo ? "Refresh analysis" : "Refresh ranking") : "Retry analysis"}
          </button>}
        </div>
        {plan && total !== undefined && (
          <div className={styles.preview}>
            <div>
              <span className={styles.note}>Actual stake</span>
              <strong>{rupees.format(total)}</strong>
              {"topDp" in plan ? <>
                <span className={styles.note}>Top 5 · 60 SP × {rupees.format(plan.topDp * 2)} · {plan.topCount} DP × {rupees.format(plan.topDp)}</span>
                <span className={styles.note}>Other 5 · 60 SP × {rupees.format(plan.otherDp * 2)} · {plan.otherCount} DP × {rupees.format(plan.otherDp)}</span>
                {plan.outcomes[1].eightPercent < 0 && <span className={styles.note}>At 8%, a covered Other 5 hit loses {rupees.format(-plan.outcomes[1].eightPercent / 100)}.</span>}
              </> : "baseDp" in plan ? <>
                {plan.topSp === plan.baseSp
                  ? <span className={styles.note}>Equal payout · 120 SP × {rupees.format(plan.baseSp)}</span>
                  : <>
                    <span className={styles.note}>Top 5 · 60 SP × {rupees.format(plan.topSp)}</span>
                    <span className={styles.note}>Other 5 · 60 SP × {rupees.format(plan.baseSp)}</span>
                  </>}
                <span className={styles.note}>All 90 DP × {rupees.format(plan.baseDp)}</span>
                <span className={styles.note}>At 8%, a hit on {plan.topSp === plan.baseSp ? "any SP or DP" : "an Other 5 SP or any DP"} loses {rupees.format(-plan.covered.eightPercent / 100)}.</span>
              </> : <span className={styles.note}>16 SP × {rupees.format(plan.sp)}</span>}
            </div>
            {total !== requestedAmount && <span className={styles.note}>
              {rupees.format(Math.abs(total - requestedAmount))} {total > requestedAmount ? "above" : "below"} entered amount
            </span>}
          </div>
        )}
        <button type="submit" className={styles.primary} disabled={!plan || !validBookieCount}>Generate slips</button>
      </form>
      {plan && <section className={styles.card} aria-labelledby="patti-payout-title">
        <h2 id="patti-payout-title">Net payout by outcome</h2>
        <p className={styles.note}>SP 150× · {!oneShot && "DP 300× · "} Commission credited on total stake.</p>
        <table className={styles.payouts}>
          <thead><tr><th scope="col">Outcome</th><th scope="col">10%</th><th scope="col">8%</th></tr></thead>
          <tbody>
            {plan.outcomes.map(row => <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{netRupees.format(row.tenPercent / 100)}</td>
              <td>{netRupees.format(row.eightPercent / 100)}</td>
            </tr>)}
          </tbody>
        </table>
        <p className={styles.note}>{oneShot ? "Ten draws assume the same stake each time. A hit is not guaranteed." : avoidTwo
          ? "120 SP · 56 DP. All 34 excluded DPs and all TPs lose the effective stake."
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
