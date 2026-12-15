import { MAX_PATTI_AMOUNT, netPaise, PATTI_HOUSES, type PattiStakeGroup } from "./patti-slips"

export const MIN_PATTI_AMOUNT = 53_325
export const FULL_BOOST_MIN = 83_325

export function payoutRow(label: string, payout: number, total: number) {
  return { label, tenPercent: netPaise(payout, total, 10), eightPercent: netPaise(payout, total, 8) }
}

export function splitHouses(topFive: readonly number[], avoid: readonly number[] = []) {
  const top = new Set(topFive)
  if (top.size !== 5 || topFive.length !== 5 || topFive.some(d => !Number.isInteger(d) || d < 0 || d > 9)) {
    throw new Error("Five distinct Sutta digits are required.")
  }
  function tier(boosted: boolean) {
    const houses = PATTI_HOUSES.filter(h => top.has(h.sutta) === boosted)
    const dp = houses.map(h => h.dp.filter(p => !avoid.some(d => p.includes(String(d)))))
    return { sp: houses.map(h => h.sp), dp, count: dp.flat().length }
  }
  return { top: tier(true), other: tier(false) }
}

export function boostedPlan(houses: ReturnType<typeof splitHouses>, topDp: number, otherDp: number, topSp = topDp * 2) {
  const { top, other } = houses
  const groups: PattiStakeGroup[] = [
    { kind: "SP", stake: topSp, houses: top.sp },
    { kind: "DP", stake: topDp, houses: top.dp },
    { kind: "SP", stake: otherDp * 2, houses: other.sp },
    { kind: "DP", stake: otherDp, houses: other.dp },
  ]
  const total = 60 * topSp + top.count * topDp + (120 + other.count) * otherDp
  const filtered = top.count + other.count < 90
  const outcomes = filtered ? [
    payoutRow("Top 5 SP or covered DP", topDp * 300, total),
    payoutRow("Other 5 SP or covered DP", otherDp * 300, total),
  ] : [
    payoutRow("Top 5 SP", topSp * 150, total),
    payoutRow("Top 5 DP", topDp * 300, total),
    payoutRow("Other 5 SP", otherDp * 300, total),
    payoutRow("Other 5 DP", otherDp * 300, total),
  ]
  outcomes.push(payoutRow(filtered ? "Excluded DP or TP" : "TP", 0, total))
  return { groups, total, topSp, topDp, otherDp, topCount: top.count, otherCount: other.count, outcomes }
}

export function getPattiStake(amount: number, topFive: readonly number[]) {
  if (!Number.isSafeInteger(amount) || amount < MIN_PATTI_AMOUNT || amount > MAX_PATTI_AMOUNT) return null
  const houses = splitHouses(topFive)
  if (amount < FULL_BOOST_MIN) {
    // ₹5 extra on each of 105 Top 5 panels costs ₹525. Each ₹1,650 base
    // unit leaves ₹15 at 10%, so 32 units cover the ₹472.50 net boost.
    const units = Math.round((amount - 525) / 1_650)
    const otherDp = units * 5
    return boostedPlan(houses, otherDp + 5, otherDp, otherDp * 2 + 5)
  }
  // Each tier costs 165 DP stakes. In ₹5 units, sum = top + other.
  // The 10% floor requires 100 × (top − other) <= sum, with matching parity.
  // Below 200 only odd sums can support a positive boost.
  const target = amount / 825
  const sum = target < 199.5 ? 2 * Math.ceil(target / 2) - 1
    : Math.min(Math.round(target), Math.floor(MAX_PATTI_AMOUNT / 825))
  const limit = Math.floor(sum / 100)
  const boost = limit - (sum - limit) % 2
  return boostedPlan(houses, (sum + boost) / 2 * 5, (sum - boost) / 2 * 5)
}
