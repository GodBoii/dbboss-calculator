import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import { ALL_PANELS } from "./predictor/panel-utils"

type DigitPair = [number, number]
const pairs: DigitPair[] = []
const pairIndex = Array.from({ length: 10 }, () => Array<number>(10).fill(-1))
for (let left = 0; left < 10; left++) {
  for (let right = left + 1; right < 10; right++) {
    pairIndex[left][right] = pairs.length
    pairs.push([left, right])
  }
}

const panelPairs = new Map(ALL_PANELS.map(panel => {
  const digits = [...new Set([...panel].map(Number))].sort((a, b) => a - b)
  return [panel, digits.flatMap((left, index) => digits.slice(index + 1).map(right => pairIndex[left][right]))]
}))

export function buildPooledPresentDigits(
  market: string, histories: Record<string, PanelRecord[]>, target: string,
): { open: DigitPair; close: DigitPair } | null {
  const pool = POOLED_ANALYSIS_MARKETS.includes(market) ? POOLED_ANALYSIS_MARKETS : [...POOLED_ANALYSIS_MARKETS, market]
  if (pool.some(name => !histories[name]?.length)) return null
  const start = new Date(Date.parse(`${target}T00:00:00Z`) - 365 * 86400000).toISOString().slice(0, 10)
  const open = Array<number>(pairs.length).fill(0)
  const close = Array<number>(pairs.length).fill(0)
  let total = 0
  for (const name of pool) {
    for (const record of histories[name]) {
      const date = getRecordISODate(record)
      if (!date || date < start || date >= target) continue
      const openPairs = panelPairs.get(record.openPanel)
      const closePairs = panelPairs.get(record.closePanel)
      if (!openPairs || !closePairs) continue
      for (const pair of openPairs) open[pair]++
      for (const pair of closePairs) close[pair]++
      total++
    }
  }
  if (!total) return null
  const topPair = (counts: number[]): DigitPair => [...pairs[counts.indexOf(Math.max(...counts))]]
  return { open: topPair(open), close: topPair(close) }
}
