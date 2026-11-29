import model from "../../research/v2_weekday_1000/open-dp-forward-model.json"
import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import { ALL_PANELS, calculateSutta } from "./predictor/panel-utils"
import { applyPanelOrder } from "./predictor/panel-top10-model"
import type { PanelPick } from "./predictor/types"
import { isPriorityPanelDay } from "./predictor/weekday-panels"

const universe = ALL_PANELS.map((panel, index) => {
  const digits = [...panel].map(Number)
  const [a, b, c] = [...digits].sort((left, right) => left - right)
  return { panel, index, digits, sutta: calculateSutta(panel), kind: new Set(digits).size,
    pairs: [10 * a + b, 10 * a + c, 10 * b + c], sum: a + b + c, span: c - a }
})
const groups = [1, 2, 3].map(kind => universe.filter(panel => panel.kind === kind))
const doubles = groups[1]
const panelIndices = new Map(universe.map(({ panel, index }) => [panel, index]))
const dpNames = new Set(doubles.map(({ panel }) => panel))
const windows = [90, 180, 365, 700]
const dayMs = 86_400_000
const zeros = (length: number) => Array<number>(length).fill(0)
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / dayMs

function counts(indices: readonly number[]) {
  const result = zeros(universe.length)
  for (const index of indices) result[index]++
  return result
}

function digitCounts(frequencies: readonly number[]) {
  const result = zeros(10)
  for (const { index, digits } of universe) for (const digit of digits) result[digit] += frequencies[index]
  return result
}

function independent(digits: readonly number[]) {
  const total = digits.reduce((sum, count) => sum + count, 10)
  return universe.map(panel => [1, 3, 6][panel.kind - 1]
    * panel.digits.reduce((value, digit) => value * ((digits[digit] + 1) / total), 1))
}

function pairLift(frequencies: readonly number[], prior: number) {
  const likelihood = independent(digitCounts(frequencies))
  return groups.map(group => {
    const mass = group.reduce((sum, panel) => sum + likelihood[panel.index], 0)
    const total = group.reduce((sum, panel) => sum + frequencies[panel.index], 0)
    const observed = zeros(100), expected = zeros(100)
    for (const { index, pairs } of group) for (const pair of pairs) {
      observed[pair] += frequencies[index]
      expected[pair] += likelihood[index] / mass * total
    }
    return observed.map((count, pair) => Math.log((count + prior) / (expected[pair] + prior)))
  })
}

function pairMean(values: readonly number[], pairs: readonly number[]) {
  return pairs.reduce((sum, pair) => sum + values[pair], 0) / 3
}

function softZ(raw: readonly number[]) {
  const values = raw.map(Math.fround)
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)
  return values.map(value => Math.fround(Math.tanh((value - mean) / (2 * Math.max(1e-6, deviation))) / 2))
}

interface Draw { ordinal: number; day: string; open: number; close: number }

function indexHistory(records: readonly PanelRecord[], cutoff: number, target: number): Draw[] {
  return records.flatMap(row => {
    const iso = getRecordISODate(row)
    const open = panelIndices.get(row.openPanel), close = panelIndices.get(row.closePanel)
    if (!iso || open === undefined || close === undefined) return []
    const ordinal = dayNumber(iso)
    return !Number.isFinite(ordinal) || ordinal < cutoff || ordinal >= target ? [] : [{ ordinal, day: row.day, open, close }]
  })
}

function windowFeatures(own: readonly Draw[], pool: readonly Draw[], cutoff: number, weekday: string) {
  const local = own.filter(draw => draw.ordinal >= cutoff)
  const peers = pool.filter(draw => draw.ordinal >= cutoff)
  const localCounts = counts(local.map(draw => draw.open))
  const pooled = counts(peers.map(draw => draw.open))
  const pooledPairs = pairLift(pooled, 90)
  const localPairs = pairLift(localCounts, 24)[1]
  const weekdayPairs = pairLift(counts(peers.filter(draw => draw.day === weekday).map(draw => draw.open)), 24)[1]
  const lagged = local.slice(1)
  const latest = own[own.length - 1]
  const reference = pairLift(counts(lagged.map(draw => draw.open)), 240)[1]
  const previousOpen = pairLift(counts(lagged.filter((_, i) => universe[local[i].open].sutta === universe[latest.open].sutta)
    .map(draw => draw.open)), 24)[1]
  const previousClose = pairLift(counts(lagged.filter((_, i) => universe[local[i].close].sutta === universe[latest.close].sutta)
    .map(draw => draw.open)), 24)[1]
  const pooledDigits = digitCounts(pooled)
  const mass = independent(digitCounts(localCounts).map((value, digit) => value + 300 * pooledDigits[digit] / Math.max(1, 3 * peers.length)))
  const expected = universe.map(panel => mass[panel.index] * Math.exp(pairMean(pooledPairs[panel.kind - 1], panel.pairs)))
  const sum = expected.reduce((total, value) => total + value, 0)
  const features = doubles.map(({ index, pairs }) => {
    const lift = pairs.map(pair => pooledPairs[1][pair])
    const repeated = pairs.find(pair => pair % 11 === 0) ?? pairs[0]
    return [lift.reduce((total, value) => total + Math.max(0, value), 0) / 3,
      pairMean(previousOpen, pairs) - pairMean(reference, pairs),
      pairMean(previousClose, pairs) - pairMean(reference, pairs),
      pairMean(localPairs, pairs) - pairMean(pooledPairs[1], pairs), pairMean(weekdayPairs, pairs),
      pooledPairs[1][repeated], (lift.reduce((total, value) => total + value, 0) - pooledPairs[1][repeated]) / 2,
      Math.log((pooled[index] + 6) / (expected[index] / sum * peers.length + 6)), Math.log(mass[index])]
  })
  return Array.from({ length: 9 }, (_, i) => softZ(features.map(row => row[i])))
}

export function rankFittedOpenDp(input: {
  market: string; target: string; weekday: string; histories: Record<string, PanelRecord[]>
  full: PanelPick[]; specialist: PanelPick[]; top: PanelPick[]; suttas: readonly { sutta: number }[]
}): PanelPick[] {
  const { market, target, weekday, histories, full, specialist, top, suttas } = input
  const baseline = specialist.slice(0, 20)
  if (!isPriorityPanelDay(target) || target <= model.training_through ||
    !(market === "Supreme Day" || POOLED_ANALYSIS_MARKETS.includes(market)) ||
    top.some(pick => dpNames.has(pick.panel))) return baseline
  const ordinal = dayNumber(target)
  const cutoff = ordinal - Math.max(...windows)
  const own = indexHistory(histories[market] ?? [], cutoff, ordinal)
  const sources = POOLED_ANALYSIS_MARKETS.filter(name => name !== market)
    .map(name => indexHistory(histories[name] ?? [], cutoff, ordinal))
  if (own.length < 180 || sources.some(rows => !rows.length)) return baseline

  const pool = sources.flat()
  const common = full.filter(pick => dpNames.has(pick.panel))
  const baselinePanels = new Set(baseline.map(pick => pick.panel))
  const order = [...baseline, ...common.filter(pick => !baselinePanels.has(pick.panel))]
  const commonRanks = new Map(common.map(({ panel }, rank) => [panel, rank]))
  const specialistRanks = new Map(order.map(({ panel }, rank) => [panel, rank]))
  const digitRanks = new Map(suttas.map(({ sutta }, rank) => [sutta, rank]))
  const historyFeatures = windows.flatMap(window => windowFeatures(own, pool, ordinal - window, weekday))
  const last = doubles.length - 1
  const scored = doubles.map(({ panel, index, sutta, sum, span }, i) => {
    const commonEvidence = Math.fround(1 - (commonRanks.get(panel) ?? last) / last)
    const position = specialistRanks.get(panel) ?? last
    const features = [commonEvidence, Math.fround(1 - position / last - (1 - (commonRanks.get(panel) ?? last) / last)),
      0, Number(baselinePanels.has(panel)), 0, Math.fround(1 - (digitRanks.get(sutta) ?? 9) / 9),
      ...historyFeatures.map(column => column[i]), Math.fround(sum / 27), Math.fround(span / 9)]
    const score = model.dp_coefficients.reduce((total, coefficient, j) => total + coefficient * features[j], 0)
    return { panel, index, base: Math.fround(1 - position / last), score }
  }).sort((a, b) => a.score - b.score)
  // Average the percentile for exact ties, as in the training scorer.
  const adjusted = []
  for (let i = 0; i < scored.length;) {
    let end = i + 1
    while (end < scored.length && scored[end].score === scored[i].score) end++
    const effect = model.recipe.weight * ((i + end - 1) / (2 * last) - 0.5)
    for (; i < end; i++) adjusted.push({ ...scored[i], score: scored[i].base + effect })
  }
  const selected = adjusted.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 20).map(pick => pick.panel)
  return applyPanelOrder(specialist, selected)
}
