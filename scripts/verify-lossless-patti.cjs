const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { buildPattiSlipsFromGroups, formatPattiSlip, MAX_PATTI_AMOUNT } = require("../src/lib/patti-slips.ts")
const { getPattiStake } = require("../src/lib/lossless-patti.ts")
const { BET_COPY_FORMATS, formatBetForCopy } = require("../src/lib/bet-copy-format.ts")
const { ALL_PANELS, calculateSutta, isDoublePanel, isTriple } = require("../src/lib/predictor/panel-utils.ts")

const five = [0, 1, 2, 3, 4]
const reference = getPattiStake(83_325, five)
assert.deepEqual([reference.total, reference.topDp, reference.otherDp], [83_325, 255, 250])
assert.deepEqual(reference.outcomes.map(r => [r.tenPercent, r.eightPercent]),
  [[150750, -15900], [150750, -15900], [750, -165900], [750, -165900], [-7499250, -7665900]])
for (const invalid of [-1, 0, 1649, 53325.5, NaN, Infinity, MAX_PATTI_AMOUNT + 1]) {
  assert.equal(getPattiStake(invalid, five), null)
}
assert.deepEqual(getPattiStake(1650, five).outcomes.map(r => [r.tenPercent, r.eightPercent]),
  [[1500,-1800], [1500,-1800], [1500,-1800], [1500,-1800], [-148500,-151800]])
assert.equal(getPattiStake(17025, five).total, 16500)
assert.equal(getPattiStake(53324, five).total, 52800)
assert.deepEqual(getPattiStake(53325, five).outcomes.map(r => [r.tenPercent, r.eightPercent]),
  [[75750, -30900], [150750, 44100], [750, -105900], [750, -105900], [-4799250, -4905900]])
assert.equal(getPattiStake(83324, five).total, 83025)
for (let amount = 1650; amount <= 170000; amount++) {
  const plan = getPattiStake(amount, five)
  const [topSp, topDp, otherSp, otherDp] = plan.outcomes.map(r => r.tenPercent)
  assert(otherSp >= 0 && otherSp === otherDp)
  assert.equal(topSp > otherSp, amount >= 53325)
  assert.equal(topDp > otherDp, amount >= 53325)
  assert.equal(topSp === topDp, amount < 53325 || amount >= 83325)
  assert(plan.total <= amount && amount - plan.total < 1650)
  assert.equal(plan.total, plan.groups.reduce((sum,g) => sum + g.houses.reduce((s,h) => s + g.stake*h.length, 0), 0))
}
assert.equal(getPattiStake(84_150, five).total, 83_325)
assert.equal(getPattiStake(165_000, five).outcomes[2].tenPercent, 0)
assert.throws(() => getPattiStake(83_325, [1, 1, 2, 3, 4]))
for (const amount of [83_325, 164_700, 165_000, 165_825, 247_500, MAX_PATTI_AMOUNT]) {
  const plan = getPattiStake(amount, five)
  assert(plan.topDp > plan.otherDp && plan.total <= MAX_PATTI_AMOUNT)
  assert(plan.outcomes[2].tenPercent >= 0)
}
function buildPattiSlips(stake, top, count) {
  return buildPattiSlipsFromGroups(getPattiStake(stake.total, top).groups, count)
}

const expected = ALL_PANELS.filter(panel => !isTriple(panel)).sort()
const digits = Array.from({ length: 10 }, (_, index) => index)
function* chooseFive(selection = [], first = 0) {
  if (selection.length === 5) yield selection
  else for (const digit of digits.slice(first)) yield* chooseFive([...selection, digit], digit + 1)
}

let sets = 0
for (const top of chooseFive()) {
  sets++
  for (const [amount, topSp, topDp, otherSp, otherDp] of [[1650,10,5,10,5], [16500,100,50,100,50], [53325,325,165,320,160], [83025,505,255,500,250]]) {
    const slips = buildPattiSlipsFromGroups(getPattiStake(amount, top).groups, 5)
    assert.deepEqual(slips.flatMap(s => s.lines.flatMap(l => l.panels)).sort(), expected)
    assert(slips.every(s => s.total === amount / 5))
    for (const line of slips.flatMap(s => s.lines)) for (const panel of line.panels) {
      const boosted = top.includes(calculateSutta(panel))
      assert.equal(line.stake, isDoublePanel(panel) ? (boosted ? topDp : otherDp) : (boosted ? topSp : otherSp))
    }
  }
  for (const bookieCount of [1, 4, 5, 6, 7, 20]) {
    const slips = buildPattiSlips(reference, top, bookieCount)
    const panels = slips.flatMap(slip => slip.lines.flatMap(line => line.panels)).sort()
    const counts = slips.map(slip => slip.panelCount)
    assert.deepEqual(panels, expected)
    assert.equal(slips.length, bookieCount)
    assert.equal(slips.reduce((total, slip) => total + slip.total, 0), reference.total)
    assert(Math.max(...counts) - Math.min(...counts) <= 1)
    for (const slip of slips) {
      assert.equal(slip.total, slip.lines.reduce((total, line) => total + line.panels.length * line.stake, 0))
      if (bookieCount === 5) assert.equal(slip.total, 16_665)
      if (bookieCount === 6) assert([13_885, 13_890].includes(slip.total))
      for (const line of slip.lines) {
        assert.equal(line.stake % 5, 0)
        for (const panel of line.panels) {
          assert.equal(line.kind, isDoublePanel(panel) ? "DP" : "SP")
          assert.equal(line.stake, (top.includes(calculateSutta(panel)) ? 255 : 250) * (line.kind === "DP" ? 1 : 2))
        }
      }
    }
  }
}
assert.equal(sets, 252)
assert(buildPattiSlips(reference, [0, 1, 2, 3, 4], 210).every(slip => slip.panelCount === 1))
const [first] = buildPattiSlips(reference, [0, 1, 2, 3, 4], 5)
const copied = formatPattiSlip(first, "Sridevi", "Open", "2026-12-01")
const blocks = copied.split("\n\n")
assert.equal(blocks[0], "Sridevi Open\n2026-12-01")
assert.equal(blocks.at(-1), "Total - ₹16665")
assert.equal(blocks.length, first.lines.length + 2)
for (const [index, line] of first.lines.entries()) {
  const suffix = ` - ₹${line.stake} se ${line.panels.length} pana`
  assert(blocks[index + 1].endsWith(suffix))
  assert.deepEqual(blocks[index + 1].slice(0, -suffix.length).match(/\d+/g), line.panels)
}
for (const format of BET_COPY_FORMATS) {
  const panels = first.lines[0].panels
  const rows = [panels.slice(0, 4), panels.slice(4, 8), panels.slice(8)]
  const separator = format.separator === "\n" ? "-" : format.separator
  const expected = rows.map(row => row.join(separator)).join(`${separator}\n`)
  assert.equal(formatBetForCopy(panels.join("-"), format.id, "bold", 4), `*${expected}*`)
}
console.log("Lossless Patti stakes, payouts, and slip splits passed for all 252 Top-5 sets.")
