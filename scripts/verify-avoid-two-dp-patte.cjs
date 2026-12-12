const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { buildAvoidTwoPattiSlips, getAvoidTwoPattiStake, MIN_AVOID_TWO_AMOUNT, readAvoidTwoDigits } = require("../src/lib/avoid-two-dp-patte.ts")
const { MAX_PATTI_AMOUNT } = require("../src/lib/patti-slips.ts")
const { ALL_PANELS, DOUBLE_PANELS, isDoublePanel, isTriple } = require("../src/lib/predictor/panel-utils.ts")

for (const invalid of [null, [], [1], [1, 5, 9], [2, 2], [2, -1], [2, 10], [2, 3.5], ["0", 2]]) {
  assert.equal(readAvoidTwoDigits(invalid), null)
}
assert.deepEqual(readAvoidTwoDigits([0, 9]), [0, 9])
assert.equal(MIN_AVOID_TWO_AMOUNT, 1_480)
for (const invalid of [0, 1_479, 7_400.5, Infinity, NaN, MAX_PATTI_AMOUNT + 1]) {
  assert.equal(getAvoidTwoPattiStake(invalid), null)
}
const examples = [
  [1_480, 1_480, 10, 5],
  [7_300, 7_400, 50, 25],
  [7_400, 7_400, 50, 25],
  [8_140, 7_400, 50, 25],
  [8_141, 8_880, 60, 30],
  [14_800, 14_800, 100, 50],
]
for (const [amount, total, sp, dp] of examples) {
  const stake = getAvoidTwoPattiStake(amount)
  assert.deepEqual([stake.total, stake.sp, stake.dp], [total, sp, dp])
}
const largest = getAvoidTwoPattiStake(MAX_PATTI_AMOUNT)
assert(largest.total <= MAX_PATTI_AMOUNT)
assert(MAX_PATTI_AMOUNT - largest.total < MIN_AVOID_TWO_AMOUNT)
assert(largest.outcomes.every(row => Number.isSafeInteger(row.tenPercent) && Number.isSafeInteger(row.eightPercent)))

const digits = Array.from({ length: 10 }, (_, digit) => digit)
const singles = ALL_PANELS.filter(panel => !isDoublePanel(panel) && !isTriple(panel))
const flat = getAvoidTwoPattiStake(7_400)
assert.deepEqual(flat.outcomes.map(({ tenPercent, eightPercent }) => [tenPercent, eightPercent]),
  [[84_000, 69_200], [-666_000, -680_800]])

for (const first of digits) {
  for (const second of digits.slice(first + 1)) {
    const avoid = readAvoidTwoDigits([first, second])
    const doubles = DOUBLE_PANELS.filter(panel => ![...panel].some(digit => avoid.includes(Number(digit))))
    assert.equal(doubles.length, 56)
    const expected = [...singles, ...doubles].sort()

    const slips = buildAvoidTwoPattiSlips(flat, avoid, 4)
    assert.deepEqual(slips.flatMap(slip => slip.lines.flatMap(line => line.panels)).sort(), expected)
    for (const slip of slips) {
      assert.equal(slip.panelCount, 44)
      assert.equal(slip.total, 1_850)
      assert.deepEqual(slip.lines.map(line => [line.kind, line.stake, line.panels.length]), [["SP", 50, 30], ["DP", 25, 14]])
      for (const line of slip.lines) {
        assert(line.panels.every(panel => isDoublePanel(panel) === (line.kind === "DP")))
      }
    }
  }
}

const doubled = getAvoidTwoPattiStake(14_800)
assert(buildAvoidTwoPattiSlips(doubled, [1, 5], 4).every(slip => slip.total === 3_700))
assert.deepEqual(doubled.outcomes.map(({ tenPercent, eightPercent }) => [tenPercent, eightPercent]),
  [[168_000, 138_400], [-1_332_000, -1_361_600]])
assert(buildAvoidTwoPattiSlips(flat, [1, 5], 176).every(slip => slip.panelCount === 1))
assert.throws(() => buildAvoidTwoPattiSlips(flat, [1, 5], 177))
assert.throws(() => buildAvoidTwoPattiSlips(flat, [1, 5], 0))
assert.throws(() => buildAvoidTwoPattiSlips(flat, [1, 5], 2.5))
console.log("Avoid 2 in DP Patte amount rounding, payouts, and slip splits passed for all 45 avoid pairs.")
