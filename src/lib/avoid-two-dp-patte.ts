import { boostedPlan, splitHouses } from "./lossless-patti"
import { MAX_PATTI_AMOUNT } from "./patti-slips"

export const MIN_AVOID_TWO_AMOUNT = 8_105
type DigitPair = readonly [number, number]

function isDigit(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 9
}

export function readDigitPair(value: unknown): DigitPair | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [first, second]: readonly unknown[] = value
  return isDigit(first) && isDigit(second) && first !== second ? [first, second] : null
}

export function getAvoidTwoPattiStake(amount: number, topFive: readonly number[], avoid: DigitPair) {
  if (!Number.isSafeInteger(amount) || amount < MIN_AVOID_TWO_AMOUNT || amount > MAX_PATTI_AMOUNT) return null
  if (!readDigitPair(avoid)) throw new Error("Two distinct avoid digits are required.")
  const houses = splitHouses(topFive, avoid)
  const unit = boostedPlan(houses, 30, 25)
  const scale = Math.min(Math.round(amount / unit.total), Math.floor(MAX_PATTI_AMOUNT / unit.total))
  return scale === 1 ? unit : boostedPlan(houses, 30 * scale, 25 * scale)
}
