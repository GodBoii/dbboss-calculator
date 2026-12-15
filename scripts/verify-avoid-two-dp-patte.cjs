const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { getAvoidTwoPattiStake, MIN_AVOID_TWO_AMOUNT, readDigitPair } = require("../src/lib/avoid-two-dp-patte.ts")
const { MAX_PATTI_AMOUNT, buildPattiSlipsFromGroups } = require("../src/lib/patti-slips.ts")
const { ALL_PANELS, calculateSutta, isDoublePanel, isTriple } = require("../src/lib/predictor/panel-utils.ts")

for (const invalid of [null, [], [1], [1, 5, 9], [2, 2], [2, -1], [2, 10], [2, 3.5], ["0", 2]]) {
  assert.equal(readDigitPair(invalid), null)
}
assert.deepEqual(readDigitPair([0, 9]), [0, 9])
const digits = Array.from({length: 10}, (_, i) => i)
const five = digits.slice(0, 5)
assert.equal(MIN_AVOID_TWO_AMOUNT, 8105)
for (const invalid of [8104, 8140.5, Infinity, NaN, MAX_PATTI_AMOUNT + 1]) {
  assert.equal(getAvoidTwoPattiStake(invalid, five, [1, 5]), null)
}
const largest = getAvoidTwoPattiStake(MAX_PATTI_AMOUNT, five, [1, 5])
assert(largest.total <= MAX_PATTI_AMOUNT)
assert(largest.outcomes.every(row => Number.isSafeInteger(row.tenPercent) && Number.isSafeInteger(row.eightPercent)))

let tested = 0
let balanced = 0
for (const a of digits) for (const b of digits.slice(a+1)) {
  const expected = ALL_PANELS.filter(p => !isTriple(p) && (!isDoublePanel(p) || (!p.includes(a) && !p.includes(b)))).sort()
  for (let mask = 0; mask < 1024; mask++) {
    const top = digits.filter(d => mask & (1 << d))
    if (top.length !== 5) continue
    const plan = getAvoidTwoPattiStake(8140, top, [a,b])
    assert.equal(plan.total, 8000 + plan.topCount * 5)
    assert.equal(plan.outcomes[1].eightPercent < 0, plan.topCount > 30)
    if (plan.topCount === 28) {
      balanced++
      assert.deepEqual(plan.outcomes.map(r => [r.tenPercent, r.eightPercent]),
        [[167400, 151120], [17400, 1120], [-732600, -748880]])
    }
    const slips = buildPattiSlipsFromGroups(plan.groups, 4)
    assert.equal(slips.reduce((sum, s) => sum + s.total, 0), plan.total)
    assert(slips.every(s => s.panelCount === 44))
    const lines = slips.flatMap(s => s.lines)
    assert.deepEqual(lines.flatMap(l => l.panels).sort(), expected)
    for (const line of lines) for (const panel of line.panels) {
      assert.equal(line.stake, (top.includes(calculateSutta(panel)) ? 30 : 25) * (isDoublePanel(panel) ? 1 : 2))
    }
    tested++
  }
}
assert.equal(tested, 11340)
assert.equal(balanced, 3100)
const unit = getAvoidTwoPattiStake(8140, five, [1,5])
assert.equal(getAvoidTwoPattiStake(16280, five, [1,5]).total, unit.total * 2)
assert(buildPattiSlipsFromGroups(unit.groups, 176).every(s => s.panelCount === 1))
for (const invalid of [0, 177, 2.5]) assert.throws(() => buildPattiSlipsFromGroups(unit.groups, invalid))
console.log("Verified all 11,340 Top 5 and avoid-pair combinations.")
