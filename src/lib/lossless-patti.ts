import { buildPattiSlipsFromGroups, netPaise, PATTI_HOUSES, type PattiSlip } from "./patti-slips"

export { formatPattiSlip, type PattiSlip } from "./patti-slips"

export const MIN_PATTI_AMOUNT = 30_000
export const MAX_PATTI_AMOUNT = Math.floor(Number.MAX_SAFE_INTEGER / 200)
export const DEFAULT_PATTI_BOOKIES = 5
export const MAX_PATTI_BOOKIES = 210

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
  const topHouses = PATTI_HOUSES.filter(house => top.has(house.sutta))
  const otherHouses = PATTI_HOUSES.filter(house => !top.has(house.sutta))
  return buildPattiSlipsFromGroups([
    { kind: "SP", stake: stake.topSp, houses: topHouses.map(house => house.sp) },
    { kind: "SP", stake: stake.otherSp, houses: otherHouses.map(house => house.sp) },
    { kind: "DP", stake: stake.dp, houses: PATTI_HOUSES.map(house => house.dp) },
  ], bookieCount, random)
}
