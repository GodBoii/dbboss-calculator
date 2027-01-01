import { useEffect, useRef, useState, type FormEvent } from "react"
import { DAY_MARKETS, NIGHT_MARKETS } from "@/lib/analysis-markets"
import { loadManualDp, type MarketSelection } from "@/lib/manual-dp"
import { replayHistoryCutoffISO } from "@/lib/prediction-contract"
import styles from "./RepeatedDpSection.module.css"

type Props = {
  date: string
  today: string
  side: MarketSelection["side"]
  cancel: () => void
  apply: (selection: MarketSelection, lists: Record<string, string[]>, shortHistory: boolean) => void
}

export default function MarketPicker({ date, today, side, cancel, apply }: Props) {
  const [model, setModel] = useState<MarketSelection["model"]>("V2")
  const [phase, setPhase] = useState(side)
  const [target, setTarget] = useState(date)
  const [markets, setMarkets] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !markets.length) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError("")
    const selection = { date: target, side: phase, model, markets }
    try {
      const result = await loadManualDp(selection, controller.signal)
      if (!controller.signal.aborted) apply(selection, result.lists, result.shortHistory)
    } catch (cause) {
      if (controller.signal.aborted) return
      setError(cause instanceof Error ? cause.message : "Could not load the selected markets.")
      setBusy(false)
    }
  }

  return (
    <form className={styles.picker} onSubmit={submit} onChange={() => setError("")}>
      <div className={styles.toolbar}>
        <h2>Load top 30 DP</h2>
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
      <fieldset disabled={busy}>
        <div className={styles.options}>
          <label>Model
            <select aria-label="Model" value={model} onChange={event => setModel(event.target.value === "V1" ? "V1" : "V2")}>
              <option>V1</option><option>V2</option>
            </select>
          </label>
          <label>Draw
            <select aria-label="Draw" value={phase} onChange={event => setPhase(event.target.value === "close" ? "close" : "open")}>
              <option value="open">Open</option><option value="close">Close</option>
            </select>
          </label>
          <label>Date (IST)
            <input type="date" value={target} min={replayHistoryCutoffISO(today)} max={today} required
              onChange={event => setTarget(event.currentTarget.value)} />
          </label>
        </div>
        <div className={styles.actions}>
          <strong aria-live="polite">{markets.length} selected</strong>
          <button type="button" disabled={!markets.length} onClick={() => { setMarkets([]); setError("") }}>Reset</button>
          <button type="submit" disabled={busy || !markets.length} className={styles.done}>
            {busy ? "Loading…" : "Done"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className={styles.markets}>
          {([["Day", DAY_MARKETS], ["Night", NIGHT_MARKETS]] as const).map(([group, names]) => (
            <fieldset key={group}>
              <legend>{group}</legend>
              {names.map(name => (
                <label key={name}>
                  <input type="checkbox" aria-label={name} checked={markets.includes(name)}
                    onChange={event => setMarkets(event.target.checked ? [...markets, name] : markets.filter(m => m !== name))} />
                  {name.replace(/ (Day|Night)$/, "")}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </fieldset>
    </form>
  )
}
