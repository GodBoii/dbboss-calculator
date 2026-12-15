const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { getOneShotStake, selectOneShot, ONE_SHOT_MAX } = require("../src/lib/one-shot.ts")
const { buildPattiSlipsFromGroups } = require("../src/lib/patti-slips.ts")
const { ALL_PANELS, calculateSutta } = require("../src/lib/predictor/panel-utils.ts")

const six = [1, 2, 3, 4, 5, 0]
const side = {
  suttas: six.map(sutta => ({ sutta })), presentDigits: [7, 3], absentDigits: [5, 8],
  rankedPanels: [...ALL_PANELS, ...ALL_PANELS].map(panel => ({panel})),
}
const { panels } = selectOneShot(side)
assert.deepEqual(panels, ALL_PANELS.filter(p => six.includes(calculateSutta(p)) &&
  new Set(p).size === 3 && /[73]/.test(p) && !/[58]/.test(p)).slice(0, 16))
const plan = getOneShotStake(160, panels)
assert.equal(plan.sp, 10)
assert.deepEqual(plan.outcomes.map(r => [r.tenPercent, r.eightPercent]),
  [[135600,135280], [-14400,-14720], [-144000,-147200], [6000,2800], [156000,152800]])
assert.equal(getOneShotStake(160, panels.slice(1)), null)
assert.equal(getOneShotStake(160, panels.map(() => panels[0])), null)
assert.equal(getOneShotStake(79, panels), null)
assert.equal(getOneShotStake(ONE_SHOT_MAX + 1, panels), null)
assert.equal(selectOneShot({...side, rankedPanels: []}).panels.length, 0)
for (const n of [1, 3, 16]) {
  const slips = buildPattiSlipsFromGroups(plan.groups, n)
  assert.equal(slips.reduce((sum, slip) => sum + slip.total, 0), 160)
  assert.deepEqual(slips.flatMap(s => s.lines[0].panels).sort(), [...panels].sort())
}
console.log("Verified One Shot V2 filters, stakes, splits and ten-draw outcomes.")
