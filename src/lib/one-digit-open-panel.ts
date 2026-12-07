import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import { MARKET_TIMINGS } from "./market-schedule"
import { bestAppearanceDigit } from "./one-digit-open"
import { ALL_PANELS, calculateSutta } from "./predictor/panel-utils"
import model from "./one-digit-open-panel-fit.json"

const digits = Array.from({ length: 10 }, (_, digit) => digit)
const pairs = digits.flatMap(left => digits.filter(right => right > left).map(right => [left, right]))
const panels = ALL_PANELS.map(panel => {
  const present = digits.map(digit => Number(panel.includes(String(digit))))
  const observed = digits.filter(digit => present[digit])
  const sutta = calculateSutta(panel)
  const features = [...present, ...pairs.map(([left, right]) => present[left] * present[right]),
    ...digits.map(digit => Number(digit === sutta)), ...[1, 2, 3].map(kind => Number(kind === observed.length)),
    ...digits.map(digit => Number(panel.split(String(digit)).length > 2))]
  return { panel, present, observed, active: features.flatMap((value, index) => value ? [index] : []) }
})
const presence = new Map(panels.map(({ panel, present }) => [panel, present]))
const slots = POOLED_ANALYSIS_MARKETS.flatMap(market => [
  { market, key: "openPanel" as const, minute: MARKET_TIMINGS[market].openMinutes },
  { market, key: "closePanel" as const, minute: MARKET_TIMINGS[market].closeMinutes },
]).sort((a, b) => a.minute - b.minute || a.market.localeCompare(b.market))

function meanPresence(values: readonly number[][]) {
  return digits.map(digit => values.reduce((total, panel) => total + panel[digit], 0) / values.length)
}

export function predictPanelOpenDigit(
  market: string, target: string, histories: Record<string, PanelRecord[]>, current: number[],
): number | null {
  if (target < model.startsOn || !model.markets.includes(market)) return null
  const minuteLimit = MARKET_TIMINGS[market].openMinutes - 45
  const peers = slots.flatMap(slot => {
    if (slot.market === market || slot.minute >= minuteLimit) return []
    const today = histories[slot.market]?.find(row => getRecordISODate(row) === target)
    const bits = today && presence.get(today[slot.key])
    return bits ? [bits] : []
  })
  const lastPeer = peers.at(-1)
  if (!lastPeer) return null
  const dated = new Map<string, { open: number[]; close: number[] }>()
  for (const row of histories[market] ?? []) {
    const date = getRecordISODate(row)
    const open = presence.get(row.openPanel)
    const close = presence.get(row.closePanel)
    if (date && date < target && open && close) dated.set(date, { open, close })
  }
  const local = [...dated.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-180).map(([, draw]) => draw)
  const last = local.at(-1)
  if (!last || local.length < 180) return null
  // Python's fit uses the Gregorian ordinal modulo seven (Monday is 1).
  const weekday = new Date(`${target}T00:00:00Z`).getUTCDay()
  const context = [1, 0, ...model.markets.map(name => Number(name === market)),
    ...Array.from({ length: 7 }, (_, i) => Number(i === weekday)), ...last.open, ...last.close,
    ...meanPresence(local.map(row => row.open)), ...meanPresence(peers), ...lastPeer]
  const coefficients = model.weights[0].map((_, feature) => context.reduce((sum, value, index) =>
    sum + value * model.weights[index][feature], 0))
  // The fit centers each panel feature. The common offset cancels when normalizing this distribution.
  const logits = panels.map(({ active }) => active.reduce((sum, index) => sum + coefficients[index], 0))
  const maximum = Math.max(...logits)
  const totals = digits.map(digit => panels.reduce((sum, panel, index) =>
    sum + (panel.observed.includes(digit) ? Math.exp(logits[index] - maximum) : 0), 0))
  const proposed = bestAppearanceDigit(totals)
  return proposed === bestAppearanceDigit(current) ? null : proposed
}
