import { ALL_PANELS, calculateSutta, isDoublePanel, isTriple } from "./predictor/panel-utils"
import { formatRandomBetForCopy } from "./bet-copy-format"

export const MIN_PATTI_AMOUNT = 30_000
export const MAX_PATTI_AMOUNT = Math.floor(Number.MAX_SAFE_INTEGER / 200)
export const DEFAULT_PATTI_BOOKIES = 5
export const MAX_PATTI_BOOKIES = 210

type SuttaHouse = { sutta: number; sp: string[]; dp: string[] }
const panelGroups = Array.from({ length: 10 }, (_, sutta): SuttaHouse => ({ sutta, sp: [], dp: [] }))
for (const panel of ALL_PANELS) {
  if (isTriple(panel)) continue
  const group = panelGroups[calculateSutta(panel)]
  const kind = isDoublePanel(panel) ? "dp" : "sp"
  group[kind].push(panel)
}

function netPaise(payout: number, total: number, commission: 8 | 10) {
  return 100 * payout - (100 - commission) * total
}

export function getPattiStake(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < MIN_PATTI_AMOUNT || amount > MAX_PATTI_AMOUNT) return null

  // DP is ₹5 × base, backup SP is twice that, and Top-5 SP adds ₹5 × boost.
  // The backup net at 10% is ₹15 × base − ₹270 × boost, so base must be at least 18 × boost.
  let best: { base: number; boost: number; total: number } | null = null
  // Adding 11 boost steps and removing 2 base steps keeps the total fixed.
  // The first 11 boost levels therefore cover every possible total.
  for (let boost = 1; boost <= 11; boost++) {
    const targetBase = (amount - 300 * boost) / 1650
    for (const roundedBase of [Math.floor(targetBase), Math.ceil(targetBase)]) {
      const base = Math.max(18 * boost, roundedBase)
      const total = 1650 * base + 300 * boost
      if (total > MAX_PATTI_AMOUNT) continue
      const distance = Math.abs(total - amount)
      const bestDistance = best ? Math.abs(best.total - amount) : Infinity
      if (!best || distance < bestDistance || (distance === bestDistance && total < best.total)) {
        best = { base, boost, total }
      }
    }
  }
  if (!best) return null

  const { total } = best
  const extraBoost = Math.floor((best.base - 18 * best.boost) / 200)
  const base = best.base - 2 * extraBoost
  const boost = best.boost + 11 * extraBoost
  const topSp = 10 * base + 5 * boost
  const otherSp = 10 * base
  const dp = 5 * base
  const outcomes = ([10, 8] as const).map(commission => ({
    commission,
    topSp: netPaise(topSp * 150, total, commission),
    otherPanel: netPaise(dp * 300, total, commission),
  }))
  return { total, topSp, otherSp, dp, outcomes }
}

type PanelLine = { kind: "SP" | "DP"; stake: number; panels: string[] }
export type PattiSlip = { number: number; total: number; panelCount: number; lines: PanelLine[] }

function shuffled<T>(entries: readonly T[], random: () => number): T[] {
  const result = [...entries]
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1))
    const value = result[index]
    result[index] = result[swap]
    result[swap] = value
  }
  return result
}

export function buildPattiSlips(
  stake: NonNullable<ReturnType<typeof getPattiStake>>,
  topFive: readonly number[],
  bookieCount: number,
  random = Math.random,
): PattiSlip[] {
  const top = new Set(topFive)
  if (topFive.length !== 5 || top.size !== 5 || topFive.some(digit => !Number.isInteger(digit) || digit < 0 || digit > 9)) {
    throw new Error("Five distinct Sutta digits are required.")
  }
  if (!Number.isInteger(bookieCount) || bookieCount < 1 || bookieCount > MAX_PATTI_BOOKIES) {
    throw new Error("Invalid number of bookies.")
  }

  const slips = Array.from({ length: bookieCount }, (_, index): PattiSlip => ({
    number: index + 1, total: 0, panelCount: 0, lines: [],
  }))
  const targets = shuffled(slips, random)
  let cursor = 0
  function deal(kind: PanelLine["kind"], price: number, houses: typeof panelGroups) {
    const lines = targets.map((): PanelLine => ({ kind, stake: price, panels: [] }))
    for (const house of shuffled(houses, random)) {
      for (const panel of shuffled(kind === "SP" ? house.sp : house.dp, random)) {
        lines[cursor % bookieCount].panels.push(panel)
        cursor++
      }
    }
    lines.forEach((line, index) => {
      if (!line.panels.length) return
      const slip = targets[index]
      const panels = shuffled(line.panels, random)
      slip.lines.push({ ...line, panels })
      slip.panelCount += panels.length
      slip.total += panels.length * price
    })
  }
  deal("SP", stake.topSp, panelGroups.filter(house => top.has(house.sutta)))
  deal("SP", stake.otherSp, panelGroups.filter(house => !top.has(house.sutta)))
  deal("DP", stake.dp, panelGroups)
  return slips
}

export function formatPattiSlip(slip: PattiSlip, market: string, side: string, date: string) {
  return [
    `${market} ${side} · ${date} · Bookie ${slip.number}`,
    ...slip.lines.map(line => `${line.kind} @ ₹${line.stake} × ${line.panels.length}\n${formatRandomBetForCopy(line.panels.join("-"))}`),
    `Total ₹${slip.total} · ${slip.panelCount} panels`,
  ].join("\n")
}
