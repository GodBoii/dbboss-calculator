import { buildPattiSlipsFromGroups, MAX_PATTI_AMOUNT, netPaise, PATTI_HOUSES } from "./patti-slips"

const SP_COUNT = 120
const DP_COUNT = 56
const DP_STAKE_STEP = 5

export const AVOID_TWO_PANEL_COUNT = SP_COUNT + DP_COUNT
export const MIN_AVOID_TWO_AMOUNT = (2 * SP_COUNT + DP_COUNT) * DP_STAKE_STEP
export const DEFAULT_AVOID_TWO_BOOKIES = 4

type AvoidDigits = readonly [number, number]

function isDigit(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 9
}

export function readAvoidTwoDigits(value: unknown): AvoidDigits | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [first, second]: readonly unknown[] = value
  return isDigit(first) && isDigit(second) && first !== second ? [first, second] : null
}

export function getAvoidTwoPattiStake(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < MIN_AVOID_TWO_AMOUNT || amount > MAX_PATTI_AMOUNT) return null

  const lower = amount - amount % MIN_AVOID_TWO_AMOUNT
  const upper = lower + MIN_AVOID_TWO_AMOUNT
  const total = upper <= MAX_PATTI_AMOUNT && upper - amount < amount - lower ? upper : lower
  const dp = total / MIN_AVOID_TWO_AMOUNT * DP_STAKE_STEP
  const sp = 2 * dp
  const outcomes = [{ label: "Covered SP or DP", payout: sp * 150 }, { label: "Excluded DP or TP", payout: 0 }].map(({ label, payout }) => ({
    label,
    tenPercent: netPaise(payout, total, 10),
    eightPercent: netPaise(payout, total, 8),
  }))

  return { total, sp, dp, outcomes }
}

export function buildAvoidTwoPattiSlips(
  stake: NonNullable<ReturnType<typeof getAvoidTwoPattiStake>>,
  avoidDigits: AvoidDigits,
  bookieCount: number,
  random = Math.random,
) {
  const [first, second] = avoidDigits.map(String)
  return buildPattiSlipsFromGroups([
    { kind: "SP", stake: stake.sp, houses: PATTI_HOUSES.map(house => house.sp) },
    { kind: "DP", stake: stake.dp, houses: PATTI_HOUSES.map(house =>
      house.dp.filter(panel => !panel.includes(first) && !panel.includes(second))) },
  ], bookieCount, random)
}
