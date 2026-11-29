import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import type { PanelRecord } from "./db"
import { ALL_PANELS, calculateSutta } from "./predictor/panel-utils"
import { isPriorityPanelDay } from "./predictor/weekday-panels"
import calibration from "./combined-close-weights.json"

const panelIndex = new Map(ALL_PANELS.map((panel, index) => [panel, index]))
const digits = ALL_PANELS.map(panel => [...new Set([...panel].map(Number))])
const pairs = digits.map(items => items.flatMap((a, i) => items.slice(i + 1).map(b => Math.min(a, b) * 10 + Math.max(a, b))))
const kinds = digits.map(items => items.length)
const suttas = ALL_PANELS.map(calculateSutta)
const sums = ALL_PANELS.map(panel => [...panel].reduce((total, digit) => total + Number(digit), 0))
const spans = digits.map(items => Math.max(...items) - Math.min(...items))
const maxima = digits.map(items => Math.max(...items))
const slots = ALL_PANELS.map((_, index) => index)
const kindFeatures = [kinds.map(kind => Number(kind === 1)), kinds.map(kind => Number(kind === 2))]
const marketFeatures = [0, 1, 2, 3, 10, 11]
const marketWeights: Readonly<Record<string, readonly number[]>> = calibration.close_pre.marketWeights

function counts(values: readonly number[], size: number): number[] {
  const totals = Array<number>(size).fill(0)
  for (const value of values) totals[value]++
  return totals
}

function groups(panels: readonly number[], group: readonly number[]): number[] {
  const totals = counts(panels.map(index => group[index]), Math.max(...group) + 1)
  return group.map(value => totals[value])
}

function gaps(panels: readonly number[], group: readonly number[]): number[] {
  const seen = Array<number>(Math.max(...group) + 1).fill(-1)
  panels.forEach((index, position) => { seen[group[index]] = position })
  return group.map(value => Math.log1p(panels.length - seen[value] - 1))
}

function incidence(panels: readonly number[], members: readonly number[][], size: number): number[] {
  const totals = Array<number>(size).fill(0)
  for (const panel of panels) for (const value of members[panel]) totals[value]++
  return members.map(values => values.reduce((sum, value) => sum + totals[value], 0))
}

function normalize(values: readonly number[]): number[] {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const std = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)
  return values.map(value => Math.max(-4, Math.min(4, (value - mean) / Math.max(std, 0.01))))
}

interface IndexedDraw {
  day: string
  open: number
  close: number
}

function indexHistory(records: readonly PanelRecord[]): IndexedDraw[] {
  return records.flatMap(row => {
    const open = panelIndex.get(row.openPanel)
    const close = panelIndex.get(row.closePanel)
    return open === undefined || close === undefined ? [] : [{ day: row.day, open, close }]
  })
}

function overlap(left: number, right: number): number {
  return digits[left].filter(digit => digits[right].includes(digit)).length
}

function historicalFeatures(
  own: readonly IndexedDraw[],
  pool: readonly IndexedDraw[][],
  day: string,
  window: number,
  extended: boolean,
): number[][] {
  const recent = own.slice(-window)
  const local = recent.map(row => row.close)
  const other = recent.map(row => row.open)
  const pooled = pool.flatMap(rows => rows.slice(-window).map(row => row.close))
  const weekdays = own.filter(row => row.day === day).slice(-Math.max(6, Math.floor(window / 5))).map(row => row.close)
  const localCounts = counts(local, 220)
  const otherCounts = counts(other, 220)
  const features = [
    localCounts, counts(pooled, 220), counts(weekdays, 220), otherCounts,
    localCounts.map((value, i) => value + otherCounts[i]),
    groups(local, suttas), groups(pooled, suttas), groups(weekdays, suttas),
    incidence(local, digits, 10), incidence(pooled, digits, 10),
    incidence(local, pairs, 100), incidence(pooled, pairs, 100),
    groups(local, kinds), groups(local, sums), groups(local, spans), groups(local, maxima),
  ]
  if (extended) {
    const previous = local[local.length - 1]
    const preceding = local.slice(0, -1)
    const following = local.slice(1)
    const afterSameDigit = following.filter((_, i) => suttas[preceding[i]] === suttas[previous])
    const afterSameKind = following.filter((_, i) => kinds[preceding[i]] === kinds[previous])
    const overlaps = counts(following.map((panel, i) => overlap(panel, preceding[i])), 4)
    const deltas = counts(following.map((panel, i) => (suttas[panel] - suttas[preceding[i]] + 10) % 10), 10)
    const shortWindow = Math.max(7, Math.floor(window / 4))
    const shortCounts = counts(local.slice(-shortWindow), 220)
    features.push(gaps(local, slots), gaps(local, suttas),
      slots.map(index => overlap(index, previous)),
      digits.map(items => items.filter(digit => digits[previous].includes((digit + 5) % 10)).length),
      groups(afterSameDigit, suttas),
      slots.map(index => overlaps[overlap(index, previous)]),
      suttas.map(digit => deltas[(digit - suttas[previous] + 10) % 10]),
      groups(afterSameKind, kinds),
      shortCounts.map((value, index) => value / shortWindow - localCounts[index] / local.length))
  }
  return features.map(normalize)
}

/** Histories are the sorted, legal, strictly pre-target rows prepared by V2. */
export function rankFittedClosePanels(input: {
  market: string
  target: string
  day: string
  histories: Record<string, PanelRecord[]>
  open: "unknown" | "panel"
  baseOrder: readonly string[]
}): string[] | undefined {
  const { market, target, day, histories, open, baseOrder } = input
  const local = marketWeights[market]
  if (!local || target < "2026-07-01" || !isPriorityPanelDay(target)) return undefined
  const own = indexHistory(histories[market] ?? [])
  const pool = POOLED_ANALYSIS_MARKETS.filter(name => name !== market).map(name => indexHistory(histories[name] ?? []))
  if (own.length < 180 || pool.some(rows => rows.length === 0)) return undefined
  const isKnown = open === "panel"
  const fitted = isKnown ? calibration.close_known : calibration.close_pre
  const long = historicalFeatures(own, pool, day, 450, !isKnown)
  const vectors = [...kindFeatures, ...long]
  if (!isKnown) vectors.push(...historicalFeatures(own, pool, day, 90, true))
  const raw = slots.map(index => vectors.reduce((sum, feature, k) => sum + feature[index] * fitted.weights[k], 0)
    + (isKnown ? 0 : marketFeatures.reduce((sum, k, j) => sum + vectors[k][index] * local[j], 0)))
  const baseRanks = new Map(baseOrder.map((panel, rank) => [panel, rank]))
  const scores = normalize(raw).map((score, index) => {
    const rank = baseRanks.get(ALL_PANELS[index]) ?? slots.length - 1
    return fitted.blend * score + (1 - fitted.blend) * (1 - 2 * rank / (slots.length - 1))
  })
  return [...slots].sort((a, b) => scores[b] - scores[a] || a - b).slice(0, 60).map(index => ALL_PANELS[index])
}
