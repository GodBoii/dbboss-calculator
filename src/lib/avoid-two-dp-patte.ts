import { netPaise, PATTI_HOUSES, type PattiStakeGroup } from "./patti-slips"

export const AVOID_TWO_PANEL_COUNT = 176
export const DEFAULT_AVOID_TWO_BOOKIES = 4

type AvoidDigits = readonly [number, number]
type StakeMode = { kind: "flat" } | { kind: "boosted"; topFive: readonly number[] }

const BASE_SP = 50
const BASE_DP = 25
const BOOSTED_SP = 60
const BOOSTED_DP = 30

function isDigit(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 9
}

export function readAvoidTwoDigits(value: unknown): AvoidDigits | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [first, second]: readonly unknown[] = value
  return isDigit(first) && isDigit(second) && first !== second ? [first, second] : null
}

export function getAvoidTwoPattiStake(avoidDigits: AvoidDigits, mode: StakeMode) {
  const [first, second] = avoidDigits.map(String)
  const eligible = PATTI_HOUSES.map(house => ({
    ...house,
    dp: house.dp.filter(panel => !panel.includes(first) && !panel.includes(second)),
  }))

  let groups: PattiStakeGroup[]
  if (mode.kind === "flat") {
    groups = [
      { kind: "SP", stake: BASE_SP, houses: eligible.map(house => house.sp) },
      { kind: "DP", stake: BASE_DP, houses: eligible.map(house => house.dp) },
    ]
  } else {
    const top = new Set(mode.topFive)
    if (mode.topFive.length !== 5 || top.size !== 5 || ![...top].every(isDigit)) {
      throw new Error("Five distinct Sutta digits are required.")
    }

    const boosted = eligible.filter(house => top.has(house.sutta))
    const base = eligible.filter(house => !top.has(house.sutta))
    groups = [
      { kind: "SP", stake: BOOSTED_SP, houses: boosted.map(house => house.sp) },
      { kind: "SP", stake: BASE_SP, houses: base.map(house => house.sp) },
      { kind: "DP", stake: BOOSTED_DP, houses: boosted.map(house => house.dp) },
      { kind: "DP", stake: BASE_DP, houses: base.map(house => house.dp) },
    ]
  }

  const total = groups.reduce((sum, group) =>
    sum + group.stake * group.houses.reduce((count, house) => count + house.length, 0), 0)
  const coveredOutcomes = mode.kind === "flat"
    ? [{ label: "Covered SP or DP", payout: BASE_SP * 150 }]
    : [
        { label: "Top-5 covered SP or DP", payout: BOOSTED_SP * 150 },
        { label: "Other covered SP or DP", payout: BASE_SP * 150 },
      ]
  const outcomes = [...coveredOutcomes, { label: "Excluded DP or TP", payout: 0 }].map(({ label, payout }) => ({
    label,
    tenPercent: netPaise(payout, total, 10),
    eightPercent: netPaise(payout, total, 8),
  }))

  return { groups, total, outcomes }
}
