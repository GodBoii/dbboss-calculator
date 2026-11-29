import { getRecordISODate, type PanelRecord } from "./db"
import { MARKET_TIMINGS } from "./market-schedule"
import { ALL_PANELS } from "./predictor/panel-utils"
import fit from "./one-digit-open-fit.json"

type Draw = { date: string; day: number; panels: readonly [string, string] }
type Charts = Record<string, Draw[]>
const digits = Array.from({ length: 10 }, (_, digit) => digit)
const legal = new Set(ALL_PANELS)
const presence = new Map(ALL_PANELS.map(panel => [panel, digits.map(digit => Number(panel.includes(String(digit))))]))
const sums = new Map(ALL_PANELS.map(panel => [panel, [...panel].reduce((total, digit) => total + Number(digit), 0) % 10]))
const millisecondsPerDay = 86400000
const dayNumber = (date: string) => Date.parse(date) / millisecondsPerDay
const weekday = (day: number) => (day + 3) % 7
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
const vector = (panel: string) => presence.get(panel)!
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

function standardize(values: number[]) {
  const mean = sum(values) / values.length
  const sd = Math.max(1e-7, Math.sqrt(sum(values.map(value => (value - mean) ** 2)) / values.length))
  return values.map(value => (value - mean) / sd)
}

export function bestAppearanceDigit(probabilities: number[]): number {
  return probabilities.indexOf(Math.max(...probabilities))
}

function indexCharts(histories: Record<string, PanelRecord[]>): Charts {
  return Object.fromEntries(fit.markets.map(market => {
    const dated = new Map<string, Draw>()
    for (const row of histories[market] ?? []) {
      const date = getRecordISODate(row)
      if (date && legal.has(row.openPanel) && legal.has(row.closePanel)) {
        dated.set(date, { date, day: dayNumber(date), panels: [row.openPanel, row.closePanel] })
      }
    }
    return [market, [...dated.values()].sort((a, b) => a.day - b.day)]
  }))
}

const earlierSlots = fit.markets.flatMap(market => {
  const timing = MARKET_TIMINGS[market]
  return [
    { market, side: 0 as const, minute: timing.openMinutes },
    { market, side: 1 as const, minute: timing.closeMinutes },
  ]
}).sort((a, b) => a.minute - b.minute || a.market.localeCompare(b.market) || a.side - b.side)

function expertScores(market: string, day: number, charts: Charts, available: ReadonlyMap<string, readonly [string, string]>): number[][] | null {
  const own = charts[market]?.filter(row => row.day < day)
  if (!own || own.length < 180) return null
  const ownByDay = new Map(own.map(row => [row.day, row]))
  const latest = own[own.length - 1].panels
  const local = own.slice(-500)
  const prior = digits.map(digit => (sum(local.map(row => vector(row.panels[0])[digit])) + 30 * .27) / (local.length + 30))
  const recent5 = own.slice(-5)
  const recent45 = own.slice(-45)
  const targetMinute = MARKET_TIMINGS[market].openMinutes
  const eligible = (buffer: number) => earlierSlots.filter(slot => slot.market !== market && slot.minute < targetMinute - buffer)
  const models = fit.models.flatMap(model => {
    const past = eligible(model.gap).flatMap(slot => {
      const panel = available.get(slot.market)?.[slot.side]
      return panel && legal.has(panel) ? [vector(panel)] : []
    })
    const recent = past.slice(-4)
    const features = digits.map(digit => [
      prior[digit], vector(latest[0])[digit], vector(latest[1])[digit],
      sum(recent5.map(row => vector(row.panels[0])[digit])) / recent5.length,
      sum(recent45.map(row => vector(row.panels[0])[digit])) / recent45.length,
      (sum(past.map(row => row[digit])) + 15 * prior[digit]) / (past.length + 15),
      (sum(recent.map(row => row[digit])) + 4 * prior[digit]) / (recent.length + 4),
      past.at(-1)?.[digit] ?? 0, past.at(-2)?.[digit] ?? 0,
      sum(past.map(row => row[digit])), past.length,
      ...digits.map(index => Number(index === digit)),
      ...fit.markets.map(name => Number(name === market)),
      ...Array.from({ length: 7 }, (_, index) => Number(index === weekday(day))),
    ].map(Math.fround))
    const logistic = features.map(row => sigmoid(model.intercept + sum(row.map((value, i) => value * model.logit[i]))))
    const boosted = features.map(row => sigmoid(model.initial + sum(model.trees.map(tree => {
      let node = tree[0]
      while (!node[5]) node = tree[row[node[1]] <= node[2] ? node[3] : node[4]]
      return node[0]
    }))))
    return [standardize(logistic), standardize(boosted)]
  })
  for (const window of [180, 365, 730]) {
    const totals = Array.from({ length: 3 }, () => Array<number>(10).fill(0))
    let sources = 0
    for (const { market: source, side } of eligible(45)) {
      const observed = available.get(source)?.[side]
      if (!observed || !legal.has(observed)) continue
      const matched = charts[source].flatMap(row => {
        const target = ownByDay.get(row.day)
        return target && row.day >= day - window ? [[row.panels[side], target.panels[0]]] : []
      })
      if (matched.length < 35) continue
      sources++
      const current = vector(observed)
      for (const digit of digits) {
        let hits = 0
        const counts = [0, 0, 0], conditional = [0, 0, 0]
        for (const [sourcePanel, targetPanel] of matched) {
          const targetValue = vector(targetPanel)[digit]
          hits += targetValue
          const sourceValues = vector(sourcePanel)
          const conditions = [
            sourceValues[digit] === current[digit],
            sums.get(sourcePanel) === sums.get(observed),
            sum(sourceValues) === sum(current),
          ]
          conditions.forEach((match, index) => {
            if (match) { counts[index]++; conditional[index] += targetValue }
          })
        }
        for (let i = 0; i < 3; i++) {
          totals[i][digit] += (conditional[i] - counts[i] * hits / matched.length) / (counts[i] + 70)
        }
      }
    }
    models.push(...totals.map(row => standardize(row.map(value => Math.fround(value / Math.max(1, sources))))))
  }
  return models
}

function sameDay(charts: Charts, date: string) {
  const rows = new Map<string, readonly [string, string]>()
  for (const [market, history] of Object.entries(charts)) {
    const row = history.find(draw => draw.date === date)
    if (row) rows.set(market, row.panels)
  }
  return rows
}

type Replay = (market: string, date: string) => number[] | null

export function predictAdaptiveOpenDigit(
  market: string,
  date: string,
  probabilities: number[],
  histories: Record<string, PanelRecord[]>,
  replay: Replay,
): number {
  const baseline = bestAppearanceDigit(probabilities)
  const day = dayNumber(date)
  if (!fit.markets.includes(market) || date < fit.starts || weekday(day) > 3) return baseline
  const charts = indexCharts(histories)
  const available = sameDay(charts, date)
  for (const [name, rows] of Object.entries(histories)) {
    const today = rows.find(row => getRecordISODate(row) === date)
    if (today) available.set(name, [today.openPanel, today.closePanel])
  }
  const scores = expertScores(market, day, charts, available)
  if (!scores) return baseline
  const all = Array<number>(15).fill(0), local = Array<number>(15).fill(0)
  let n = 0, own = 0
  function record(name: string, deltas: number[]) {
    n++
    deltas.forEach((value, i) => { all[i] += value })
    if (name !== market) return
    own++
    deltas.forEach((value, i) => { local[i] += value })
  }
  const archived: Readonly<Record<string, Readonly<Record<string, number[]>>>> = fit.history
  for (const [past, rows] of Object.entries(archived)) {
    if (past >= date || dayNumber(past) < day - 60) continue
    for (const [name, deltas] of Object.entries(rows)) record(name, deltas)
  }
  const laterDates = new Set(Object.values(charts).flatMap(rows => rows
    .filter(row => row.date > fit.through && row.day < day && row.day >= day - 60 && weekday(row.day) < 4)
    .map(row => row.date)))
  for (const past of [...laterDates].sort()) {
    const draws = sameDay(charts, past)
    for (const [name, panels] of draws) {
      const probabilities = replay(name, past)
      const experts = probabilities && expertScores(name, dayNumber(past), charts, draws)
      if (!probabilities || !experts) continue
      const z = standardize(probabilities)
      const actual = vector(panels[0])
      const hit = actual[bestAppearanceDigit(probabilities)]
      record(name, experts.map(expert => actual[bestAppearanceDigit(z.map((value, i) => .75 * value + .25 * expert[i]))] - hit))
    }
  }
  const advantage = all.map((value, i) => .5 * value / (n + 40) + .5 * local[i] / (own + 30))
  const max = Math.max(...advantage)
  if (max <= 0) return baseline
  const weights = advantage.map(value => Math.exp(32 * (value - max)))
  const total = sum(weights)
  return bestAppearanceDigit(standardize(probabilities).map((value, digit) =>
    .75 * value + .25 * sum(scores.map((expert, i) => weights[i] * expert[digit])) / total))
}
