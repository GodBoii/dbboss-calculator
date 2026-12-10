import fit from "./combined-close-present-fit.json"

const DIGIT_COUNT = 10
const beforeOpen: Readonly<Record<string, readonly number[]>> = fit.beforeOpen
export const CLOSE_PRESENT_OFFSET_START = fit.trainedBefore

/** The caller supplies the panel distribution and distinct digits in ALL_PANELS order. */
export function closePresentOffsetWeights({
  market, declaredPanel, previousClose, panelDigits, distribution,
}: {
  market: string
  declaredPanel: string | null
  previousClose: string
  panelDigits: readonly (readonly number[])[]
  distribution: readonly number[]
}): number[] | null {
  const lift = declaredPanel ? fit.confirmedOpen.lift : beforeOpen[market]
  if (!lift) return null
  const reference = [...new Set([...(declaredPanel ?? previousClose)].map(Number))]
  const logLift = lift.map(Math.log)
  const strength = declaredPanel ? fit.confirmedOpen.strength : 1
  const digitWeights = logLift.map((_, digit) => reference.reduce((sum, source) =>
    sum + logLift[(digit - source + DIGIT_COUNT) % DIGIT_COUNT], 0) / reference.length)
  return distribution.map((value, index) => {
    const digits = panelDigits[index]
    const adjustment = digits.reduce((sum, digit) => sum + digitWeights[digit], 0) / digits.length
    // A common normalization factor would leave the pair ordering the same.
    return value * Math.exp(strength * adjustment)
  })
}
