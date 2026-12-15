import { readDigitPair } from "./avoid-two-dp-patte"
import type { CombinedSide } from "./combined-prediction"
import { payoutRow } from "./lossless-patti"
import { MAX_PATTI_AMOUNT, PATTI_HOUSES, type PattiStakeGroup } from "./patti-slips"

export const ONE_SHOT_COUNT = 16
export const ONE_SHOT_UNIT = ONE_SHOT_COUNT * 5
export const ONE_SHOT_MAX = Math.floor(MAX_PATTI_AMOUNT / 10)

export function selectOneShot(side: CombinedSide) {
  const six = side.suttas.slice(0, 6).map(pick => pick.sutta)
  const common = readDigitPair(side.presentDigits)
  const cut = readDigitPair(side.absentDigits)
  const houses = PATTI_HOUSES.filter(h => six.includes(h.sutta))
  if (!common || !cut || houses.length !== 6) throw new Error("Incomplete V2 One Shot ranking.")
  const eligible = new Set(houses.flatMap(h => h.sp))
  const picks = new Set<string>()
  for (const { panel } of side.rankedPanels) {
    if (!eligible.has(panel) || cut.some(d => panel.includes(String(d)))) continue
    if (common.some(d => panel.includes(String(d)))) picks.add(panel)
    if (picks.size === ONE_SHOT_COUNT) break
  }
  return { six, common, cut, panels: [...picks] }
}

export function getOneShotStake(amount: number, panels: readonly string[]) {
  if (!Number.isSafeInteger(amount) || amount < ONE_SHOT_UNIT || amount > ONE_SHOT_MAX) return null
  if (panels.length !== ONE_SHOT_COUNT || new Set(panels).size !== ONE_SHOT_COUNT ||
      panels.some(p => !PATTI_HOUSES.some(h => h.sp.includes(p)))) return null
  const units = Math.min(Math.round(amount / ONE_SHOT_UNIT), Math.floor(ONE_SHOT_MAX / ONE_SHOT_UNIT))
  const total = units * ONE_SHOT_UNIT
  const sp = units * 5
  const groups: PattiStakeGroup[] = [{ kind: "SP", stake: sp, houses: [panels] }]
  const payout = sp * 150
  return { groups, total, sp, outcomes: [
    payoutRow("SP hit", payout, total),
    payoutRow("Miss", 0, total),
    payoutRow("0 hits in 10", 0, total * 10),
    payoutRow("1 hit in 10", payout, total * 10),
    payoutRow("2 hits in 10", payout * 2, total * 10),
  ] }
}
