import { DAY_MARKETS, NIGHT_MARKETS } from "../analysis-markets"
import { getRecordISODate, type PanelRecord } from "../db"
import { ALL_PANELS, calculateSutta } from "../predictor/panel-utils"
import fit from "./expert-fit.json"
import type { SuttaPick } from "./types"

type Phase = "open" | "close" | "adjusted"
type Draw = { open: number; close: number; openPanel: string; closePanel: string }
const legal = new Set(ALL_PANELS)
const digits = Array.from({ length: 10 }, (_, d) => d)
const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]

function history(records: PanelRecord[], start: string, target: string) {
  const rows = new Map<string, Draw>()
  for (const row of records) {
    const date = getRecordISODate(row)
    if (!date || date < start || date >= target || !legal.has(row.openPanel) || !legal.has(row.closePanel)) continue
    rows.set(date, { open: calculateSutta(row.openPanel), close: calculateSutta(row.closePanel),
      openPanel: row.openPanel, closePanel: row.closePanel })
  }
  return [...rows.keys()].sort().map(date => rows.get(date)!)
}

function histogram(values: number[]) {
  const counts = digits.map(() => 0)
  for (const digit of values) counts[digit]++
  return counts
}

// Order matches the forward and complementary signals in sutta_december_experts.py.
function signals(own: Draw[], pool: Draw[][], phase: Phase, openPanel: string | null) {
  const side = phase === "open" ? "open" : "close"
  const panel = side === "open" ? "openPanel" : "closePanel"
  const counts: number[][] = []
  for (const sample of [own, own.slice(-3), pool.flatMap(rows => rows.slice(-3))]) {
    counts.push(histogram(sample.map(row => row[side])))
    counts.push(histogram(sample.flatMap(row => [...new Set(row[panel])].map(Number))))
  }
  for (const lag of [1, 2, 7]) {
    const anchor = own.at(-lag)
    for (const ref of [side, side === "open" ? "close" : "open"] as const) {
      const offsets = digits.map(() => 0)
      if (anchor) for (const rows of pool) {
        for (let i = lag; i < rows.length; i++) {
          offsets[(anchor[ref] + rows[i][side] - rows[i - lag][ref] + 10) % 10]++
        }
      }
      counts.push(offsets)
    }
  }
  if (phase === "adjusted" && openPanel) {
    const open = calculateSutta(openPanel)
    counts.push(histogram(pool.flatMap(rows => rows.map(row => (open + row.close - row.open + 10) % 10))))
  }
  return counts
}

function votes(tie: number[], counts: number[][], scores: number[]) {
  const vote = digits.map(() => 0)
  let total = 0
  for (const [i, freq] of counts.entries()) {
    const first = new Set([...tie].sort((a, b) => freq[b] - freq[a]).slice(0, 5))
    // Stored rewards are twice the centered hits. The other five have opposite reward.
    const positive = Math.exp(0.075 * scores[i + 1])
    const negative = Math.exp(-0.075 * scores[i + 1])
    total += positive + negative
    for (const d of digits) vote[d] += first.has(d) ? positive : negative
  }
  return vote.map(value => value / total)
}

export function expertTopFive(
  version: "v1" | "v2", phase: Phase, market: string, target: string, ranking: SuttaPick[],
  histories: Record<string, PanelRecord[]>, openPanel: string | null = null,
) {
  const scores = fit[`${version}${phase}`].findLast(([date]) => date < Number(target.replaceAll("-", "")))
  if (!scores || ranking.length !== 10 || !markets.includes(market)
    || (phase === "adjusted" && !legal.has(openPanel ?? ""))) return ranking
  const cutoff = new Date(Date.parse(target) - 31 * 86400000).toISOString().slice(0, 10)
  const start = cutoff < "2026-12-01" ? "2026-12-01" : cutoff
  const pool = markets.map(name => history(histories[name] ?? [], start, target))
  const own = pool[markets.indexOf(market)]
  if (!own.length) return ranking
  const base = ranking.slice(0, 5).map(p => p.sutta)
  const tie = [...base, ...digits.filter(d => !base.includes(d))]
  const vote = votes(tie, signals(own, pool, phase, openPanel), scores)
  let five = base
  if (version === "v2" && phase !== "open") {
    const rounded = vote.map(value => Math.round(value * 1e12))
    five = tie.sort((a, b) => rounded[b] - rounded[a]).slice(0, 5)
  } else {
    const drop = base.reduce((a, b) => vote[a] < vote[b] ? a : b)
    const add = tie.slice(5).reduce((a, b) => vote[a] >= vote[b] ? a : b)
    if (vote[add] <= vote[drop] + 0.05) return ranking
    five = base.map(d => d === drop ? add : d)
  }
  const order = [...five, ...ranking.map(p => p.sutta).filter(d => !five.includes(d))]
  return ranking.map((pick, i) => ({ ...pick, sutta: order[i] }))
}
