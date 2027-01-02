import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import type { MarketSide } from "./market-schedule"
import { ALL_PANELS, calculateSutta } from "./predictor/panel-utils"
import fit from "./sp-tail-fit.json"

const windows = [7, 30, 90, 365, 840]
const singles = ALL_PANELS.filter(p => new Set(p).size === 3)
const index = new Map(singles.map((p, i) => [p, i]))
const family = singles.map(p => [...p].map(d => Number(d) % 5).sort().join(""))
const overlap = (p: string, q: string) => [...p].filter(d => q.includes(d)).length
const shared = singles.map(p => singles.map(q => overlap(p, q)))
const day = (iso: string) => Date.parse(iso) / 86400000

type Input = { market: string; date: string; side: MarketSide; open: string | null
  first: string[]; v1: string[]; v2: string[] }

export function usesRidge(market: string, date: string) {
  return date >= "2027-01-01" && fit.markets.includes(market)
}

// Caller supplies deduplicated completed chart rows. Target-day rows never enter counts.
function counts(input: Input, pool: Record<string, PanelRecord[]>) {
  const target = day(input.date)
  const values = singles.map(() => ({ history: new Float64Array(15), weekday: 0, gap: 841 }))
  for (const market of POOLED_ANALYSIS_MARKETS) {
    for (const row of pool[market]) {
      const iso = getRecordISODate(row)
      if (!iso) continue
      const age = target - day(iso)
      if (age < 1 || age > 840) continue
      for (const side of ["open", "close"] as const) {
        const i = index.get(side === "open" ? row.openPanel : row.closePanel)
        if (i === undefined) continue
        const v = values[i]
        const local = market === input.market
        if (local) {
          v.gap = Math.min(v.gap, age)
          if (side === input.side && age <= 756 && age % 7 === 0) v.weekday++
        }
        for (let w = 0; w < windows.length; w++) {
          if (age > windows[w]) continue
          v.history[3*w + (local ? 0 : 2)]++
          if (local && side === input.side) v.history[3*w + 1]++
        }
      }
    }
  }
  return values
}

// Feature order matches research/panel_bands/tail.py design(). Normalize over
// exactly the 90 unused singles, preserving the original V2 order for ties.
export function ridgeTail(input: Input, pool: Record<string, PanelRecord[]>, weights = fit.weights) {
  const { first, v1, v2 } = input
  const remaining = v2.filter(p => !first.includes(p))
  if (remaining.length !== 90 || new Set(v2).size !== 120 || v2.some(p => !index.has(p))) {
    throw new Error("Incomplete scheduled SP ranking")
  }
  const values = counts(input, pool)
  const mean30 = values.reduce((n, v) => n + v.history[3], 0) / singles.length
  const open = input.side === "close" ? input.open ?? "" : ""
  const opposite = [...open].map(d => (Number(d) + 5) % 10).join("")
  const features = remaining.map(p => {
    const i = index.get(p)!
    const v = values[i]
    const x = [...v.history, v.weekday, Math.log1p(v.gap)]
    for (const offset of [0, 6, 12]) {
      let digits = 0, pairs = 0, related = 0
      for (let j = 0; j < values.length; j++) {
        const n = values[j].history[offset]
        digits += shared[i][j] * n
        if (shared[i][j] === 2) pairs += n
        if (family[i] === family[j]) related += n
      }
      x.push(digits, pairs, related)
    }
    const sum = calculateSutta(p)
    const rank = v1.indexOf(p)
    x.push(Number(overlap(p, open) >= 2), Number(overlap(p, open) === 1),
      Number(overlap(p, opposite) >= 2), Number(open !== "" && sum === calculateSutta(open)),
      Number(v.history[3] > mean30 + 0.8), rank < 0 ? 0 : 30 - rank,
      first.reduce((n, q) => n + overlap(p, q), 0),
      first.filter(q => calculateSutta(q) === sum).length, v2.indexOf(p))
    return x
  })
  if (weights.length !== features[0].length) throw new Error("SP tail fit does not match features")
  const scores = new Float64Array(remaining.length)
  weights.forEach((weight, k) => {
    const mean = features.reduce((s, x) => s + x[k], 0) / features.length
    const variance = features.reduce((s, x) => s + (x[k] - mean) ** 2, 0) / features.length
    const scale = weight / Math.max(0.01, Math.sqrt(variance))
    features.forEach((x, j) => { scores[j] += (x[k] - mean) * scale })
  })
  return remaining.map((panel, j) => ({ panel, score: scores[j] }))
    .sort((a, b) => b.score - a.score).slice(0, 30).map(v => v.panel)
}
