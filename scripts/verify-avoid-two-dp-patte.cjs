const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { getAvoidTwoPattiStake, readAvoidTwoDigits } = require("../src/lib/avoid-two-dp-patte.ts")
const { buildPattiSlipsFromGroups } = require("../src/lib/patti-slips.ts")
const { ALL_PANELS, DOUBLE_PANELS, calculateSutta, isDoublePanel, isTriple } = require("../src/lib/predictor/panel-utils.ts")

for (const invalid of [null, [], [1], [1, 5, 9], [2, 2], [2, -1], [2, 10], [2, 3.5], ["0", 2]]) {
  assert.equal(readAvoidTwoDigits(invalid), null)
}
assert.deepEqual(readAvoidTwoDigits([0, 9]), [0, 9])
assert.throws(() => getAvoidTwoPattiStake([1, 5], { kind: "boosted", topFive: [0, 1, 2, 3, 3] }))

const digits = Array.from({ length: 10 }, (_, digit) => digit)
const singles = ALL_PANELS.filter(panel => !isDoublePanel(panel) && !isTriple(panel))
const topFiveSets = Array.from({ length: 1024 }, (_, mask) => digits.filter(digit => mask & (1 << digit)))
  .filter(set => set.length === 5)

for (const first of digits) {
  for (const second of digits.slice(first + 1)) {
    const avoid = readAvoidTwoDigits([first, second])
    const doubles = DOUBLE_PANELS.filter(panel => ![...panel].some(digit => avoid.includes(Number(digit))))
    assert.equal(doubles.length, 56)
    const expected = [...singles, ...doubles].sort()

    const flat = getAvoidTwoPattiStake(avoid, { kind: "flat" })
    assert.equal(flat.total, 7_400)
    assert.deepEqual(flat.outcomes.map(({ tenPercent, eightPercent }) => [tenPercent, eightPercent]),
      [[84_000, 69_200], [-666_000, -680_800]])
    const slips = buildPattiSlipsFromGroups(flat.groups, 4)
    assert.deepEqual(slips.flatMap(slip => slip.lines.flatMap(line => line.panels)).sort(), expected)
    for (const slip of slips) {
      assert.equal(slip.panelCount, 44)
      assert.equal(slip.total, 1_850)
      assert.deepEqual(slip.lines.map(line => [line.kind, line.stake, line.panels.length]), [["SP", 50, 30], ["DP", 25, 14]])
    }

    for (const topFive of topFiveSets) {
      const boost = getAvoidTwoPattiStake(avoid, { kind: "boosted", topFive })
      const boostedDoubles = doubles.filter(panel => topFive.includes(calculateSutta(panel))).length
      assert.equal(boost.total, 8_000 + 5 * boostedDoubles)
      const split = buildPattiSlipsFromGroups(boost.groups, 4)
      assert.equal(split.reduce((sum, slip) => sum + slip.total, 0), boost.total)
      assert.deepEqual(split.flatMap(slip => slip.lines.flatMap(line => line.panels)).sort(), expected)
      for (const slip of split) {
        assert.equal(slip.panelCount, 44)
        for (const line of slip.lines) {
          const base = line.kind === "SP" ? 50 : 25
          for (const panel of line.panels) {
            assert.equal(line.kind === "DP", isDoublePanel(panel))
            assert.equal(line.stake, topFive.includes(calculateSutta(panel)) ? base * 1.2 : base)
          }
        }
      }
    }
  }
}

const example = getAvoidTwoPattiStake([1, 5], { kind: "boosted", topFive: [1, 2, 3, 4, 5] })
assert.equal(example.total, 8_140)
assert(buildPattiSlipsFromGroups(example.groups, 4).every(slip => slip.total === 2_035))
assert.deepEqual(example.outcomes.map(({ tenPercent, eightPercent }) => [tenPercent, eightPercent]),
  [[167_400, 151_120], [17_400, 1_120], [-732_600, -748_880]])
assert(buildPattiSlipsFromGroups(example.groups, 176).every(slip => slip.panelCount === 1))
assert.throws(() => buildPattiSlipsFromGroups(example.groups, 177))
assert.throws(() => buildPattiSlipsFromGroups(example.groups, 0))
assert.throws(() => buildPattiSlipsFromGroups(example.groups, 2.5))
console.log("Avoid 2 in DP Patte stakes and slips passed for all 45 avoid pairs and 252 Top-5 sets.")
