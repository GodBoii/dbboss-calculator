import { applyRankProbabilities } from "./shared"
import type { SuttaPick } from "./types"

export const IMPROVED_SUTTA_COUNT = 5
export type SuttaDraw = { date: string; open: number; close: number }
type Side = "open" | "close"
type Histogram = { same: number[]; other: number[]; count: number }
const digits = Array.from({ length: 10 }, (_, index) => index)
const dayMs = 86_400_000

function histogram() {
  return Array<number>(10).fill(0)
}

function delta(value: number, reference: number) {
  return (value - reference + 10) % 10
}

function countOffsets(histories: readonly (readonly SuttaDraw[])[], lag: number, side: Side, cutoff: string, target: string): Histogram {
  const counts = { same: histogram(), other: histogram(), count: 0 }
  const other = side === "close" ? "open" : "close"
  for (const rows of histories) {
    for (let i = lag; i < rows.length; i++) {
      const outcome = rows[i]
      if (outcome.date >= target) break
      if (outcome.date < cutoff) continue
      const reference = rows[i - lag]
      counts.same[delta(outcome[side], reference[side])]++
      counts.other[delta(outcome[side], reference[other])]++
      counts.count++
    }
  }
  return counts
}

function offsetRates(local: SuttaDraw[], pool: readonly (readonly SuttaDraw[])[],
  side: Side, lag: number, cutoff: string, target: string, localWeight: boolean) {
  const reference = local.at(-lag)
  if (!reference) return null
  const shared = countOffsets(pool, lag, side, cutoff, target)
  if (!shared.count) return null
  const own = localWeight ? countOffsets([local], lag, side, cutoff, target) : null
  const other = side === "close" ? "open" : "close"
  return digits.map(digit => {
    const same = delta(digit, reference[side])
    const opposite = delta(digit, reference[other])
    const priorSame = (shared.same[same] + 5) / (shared.count + 50)
    const priorOther = (shared.other[opposite] + 5) / (shared.count + 50)
    const sameRate = own ? (own.same[same] + 500 * priorSame) / (own.count + 500) : priorSame
    const otherRate = own ? (own.other[opposite] + 500 * priorOther) / (own.count + 500) : priorOther
    return 0.75 * sameRate + 0.25 * otherRate
  })
}

function rankScores(order: readonly number[]) {
  const scores = histogram()
  for (const [i, digit] of order.entries()) {
    scores[digit] = i === 9 ? 0.055 : 0.145 + i * ((0.055 - 0.145) / 9)
  }
  return scores
}

function ranked(scores: number[], baseline: number[]) {
  return [...digits].sort((a, b) => scores[b] - scores[a] || baseline[b] - baseline[a])
}

function toPicks(order: number[]) {
  return applyRankProbabilities(order.map((sutta, i) => ({
    rank: i + 1, sutta, score: 100 - i * 10, probabilityPct: 0,
  })))
}

export function buildImprovedSuttas(input: {
  target: string
  localHistory: SuttaDraw[]
  pool: SuttaDraw[][]
  open: SuttaPick[]
  close: SuttaPick[]
  nativeOpen: SuttaPick[]
  knownOpen: number | null
  fullOpen: boolean
}) {
  const { target, pool, knownOpen } = input
  const targetTime = Date.parse(`${target}T00:00:00Z`)
  const cutoff = new Date(targetTime - 730 * dayMs).toISOString().slice(0, 10)
  const local = input.localHistory.filter(row => row.date >= cutoff && row.date < target)
  const openBase = rankScores(input.open.map(pick => pick.sutta))
  const closeBase = rankScores(input.close.map(pick => pick.sutta))
  const lagWeights = [4, 3, 2, 1, 1]
  const openOffsets = [1, 2, 3, 5, 7].map(lag => offsetRates(local, pool, "open", lag, cutoff, target, true))
  let open = input.open
  if (openOffsets.every(scores => scores !== null)) {
    const sameWeekday = histogram()
    for (const row of local) {
      if ((targetTime - Date.parse(`${row.date}T00:00:00Z`)) % (7 * dayMs) === 0) sameWeekday[row.open]++
    }
    const native = rankScores(input.nativeOpen.map(pick => pick.sutta))
    const weekday = rankScores(ranked(sameWeekday, openBase))
    const lag = rankScores(ranked(digits.map(d => openOffsets.reduce((sum, scores, i) =>
      sum + scores[d] * lagWeights[i], 0) / 11), openBase))
    open = toPicks(ranked(digits.map(d => (openBase[d] + native[d] + lag[d] + weekday[d]) / 4), openBase))
  }

  if (knownOpen !== null && !input.fullOpen) return { open, close: input.close }
  const one = offsetRates(local, pool, "close", 1, cutoff, target, false)
  const seven = offsetRates(local, pool, "close", 7, cutoff, target, true)
  if (!one || !seven) return { open, close: input.close }
  const closeScores = digits.map(d => (one[d] + seven[d]) / 2)
  if (knownOpen !== null) {
    const counts = histogram(), conditional = histogram()
    let total = 0, matched = 0
    for (const history of pool) {
      for (const row of history) {
        if (row.date < cutoff || row.date >= target) continue
        counts[row.close]++
        total++
        if (row.open === knownOpen) {
          conditional[row.close]++
          matched++
        }
      }
    }
    for (const digit of digits) {
      const marginal = (counts[digit] + 5) / (total + 50)
      const givenOpen = (conditional[digit] + 100 * marginal) / (matched + 100)
      closeScores[digit] = Math.log(closeScores[digit]) + 0.10 * Math.log(givenOpen / marginal)
    }
  }
  return { open, close: toPicks(ranked(closeScores, closeBase)) }
}

export function suttaRanking(side: { suttas: SuttaPick[]; topFiveSuttas?: SuttaPick[] }, count: number) {
  return count === IMPROVED_SUTTA_COUNT ? side.topFiveSuttas ?? side.suttas : side.suttas
}
