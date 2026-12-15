import { MAX_PATTI_AMOUNT, netPaise, PATTI_HOUSES, type PattiStakeGroup } from "./patti-slips"

export const MIN_PATTI_AMOUNT = 1_650
export const SP_BOOST_MIN = 30_000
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

export function boostedPlan(houses: ReturnType<typeof splitHouses>, topDp: number, otherDp: number) {
  const { top, other } = houses
  const groups: PattiStakeGroup[] = [
    { kind: "SP", stake: topDp * 2, houses: top.sp },
    { kind: "DP", stake: topDp, houses: top.dp },
    { kind: "SP", stake: otherDp * 2, houses: other.sp },
    { kind: "DP", stake: otherDp, houses: other.dp },
  ]
  const total = (120 + top.count) * topDp + (120 + other.count) * otherDp
  const filtered = top.count + other.count < 90
  return { groups, total, topDp, otherDp, topCount: top.count, otherCount: other.count, outcomes: [
    payoutRow("Top 5 SP or covered DP", topDp * 300, total),
    payoutRow("Other 5 SP or covered DP", otherDp * 300, total),
    payoutRow(filtered ? "Excluded DP or TP" : "TP", 0, total),
  ] }
}

function lowerStake(amount: number, houses: ReturnType<typeof splitHouses>) {
  // ₹10 per SP and ₹5 per DP leave ₹15 per unit on a covered hit at 10%.
  // Each extra ₹5 on the 60 Top-5 SPs costs ₹270 net, requiring 18 units.
  // Only zero, one or two such steps fit below the full boost threshold.
  function candidate(steps: number) {
    const extra = steps * 300
    const units = Math.max(1, 18 * steps, Math.round((amount - extra) / MIN_PATTI_AMOUNT))
    return { units, steps, total: units * MIN_PATTI_AMOUNT + extra }
  }
  const first = candidate(amount < SP_BOOST_MIN ? 0 : 1)
  const second = candidate(2)
  const { units, steps, total } = Math.abs(second.total - amount) < Math.abs(first.total - amount) ? second : first
  const baseDp = units * 5
  const baseSp = baseDp * 2
  const topSp = baseSp + steps * 5
  const groups: PattiStakeGroup[] = steps ? [
    { kind: "SP", stake: topSp, houses: houses.top.sp },
    { kind: "SP", stake: baseSp, houses: houses.other.sp },
  ] : [{ kind: "SP", stake: baseSp, houses: PATTI_HOUSES.map(h => h.sp) }]
  groups.push({ kind: "DP", stake: baseDp, houses: PATTI_HOUSES.map(h => h.dp) })
  const covered = payoutRow(steps ? "Other 5 SP or any DP" : "Any SP or DP", baseSp * 150, total)
  return { groups, total, baseDp, baseSp, topSp, covered, outcomes: [
    ...(steps ? [payoutRow("Top 5 SP", topSp * 150, total)] : []),
    covered,
    payoutRow("TP", 0, total),
  ] }
}

export function getPattiStake(amount: number, topFive: readonly number[]) {
  if (!Number.isSafeInteger(amount) || amount < MIN_PATTI_AMOUNT || amount > MAX_PATTI_AMOUNT) return null
  const houses = splitHouses(topFive)
  if (amount < FULL_BOOST_MIN) return lowerStake(amount, houses)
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
