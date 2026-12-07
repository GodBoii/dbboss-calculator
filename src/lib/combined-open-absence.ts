import fit from "./combined-open-absence-fit.json"

type ScoredPair = { digits: number[]; probability: number }
const offsets: Readonly<Record<string, readonly number[]>> = fit.offsets

export const OPEN_ABSENCE_CALIBRATION_START = fit.startsOn

export function calibrateOpenAbsence(market: string, pairs: ScoredPair[], baseline: number[]): number[] {
  const correction = offsets[market]
  if (!correction || !pairs.length) return baseline
  let raw = pairs[0], adjusted = raw
  let highest = -Infinity
  for (const pair of pairs) {
    if (pair.probability > raw.probability) raw = pair
    const score = pair.probability - correction[pair.digits[0]] - correction[pair.digits[1]]
    if (score > highest) {
      highest = score
      adjusted = pair
    }
  }
  return adjusted === raw ? baseline : [...adjusted.digits]
}
