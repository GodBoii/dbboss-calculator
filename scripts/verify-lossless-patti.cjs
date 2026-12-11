const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { buildPattiSlips, formatPattiSlip, getPattiStake } = require("../src/lib/lossless-patti.ts")
const { BET_COPY_FORMATS, formatBetForCopy } = require("../src/lib/bet-copy-format.ts")
const { ALL_PANELS, calculateSutta, isDoublePanel, isTriple } = require("../src/lib/predictor/panel-utils.ts")

const reference = getPattiStake(33_300)
assert.deepEqual([reference.total, reference.topSp, reference.otherSp, reference.dp], [33_300, 205, 200, 100])
assert.deepEqual(reference.outcomes, [
  { commission: 10, topSp: 78_000, otherPanel: 3_000 },
  { commission: 8, topSp: 11_400, otherPanel: -63_600 },
])
assert.equal(getPattiStake(29_999), null)
assert.equal(getPattiStake(30_000).outcomes[0].otherPanel, 0)
assert.equal(getPattiStake(32_475).total, 31_650)
assert.equal(getPattiStake(33_000).total, 33_300)
assert.equal(getPattiStake(34_000).total, 33_300)
assert.equal(getPattiStake(60_000).topSp, 370)
assert.equal(getPattiStake(100_000).outcomes[0].otherPanel >= 0, true)
assert.deepEqual([getPattiStake(360_000).topSp, getPattiStake(360_000).otherSp], [2220, 2160])
assert.throws(() => buildPattiSlips(reference, [0, 1, 2, 3, 3], 5))
assert.throws(() => buildPattiSlips(reference, [0, 1, 2, 3, 4], 0))

const expected = ALL_PANELS.filter(panel => !isTriple(panel)).sort()
const digits = Array.from({ length: 10 }, (_, index) => index)
function* chooseFive(selection = [], first = 0) {
  if (selection.length === 5) yield selection
  else for (const digit of digits.slice(first)) yield* chooseFive([...selection, digit], digit + 1)
}

let sets = 0
for (const top of chooseFive()) {
  sets++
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
      if (bookieCount === 5) assert.equal(slip.total, 6_660)
      if (bookieCount === 6) assert.equal(slip.total, 5_550)
      for (const line of slip.lines) {
        assert.equal(line.stake % 5, 0)
        for (const panel of line.panels) {
          assert.equal(line.kind, isDoublePanel(panel) ? "DP" : "SP")
          assert.equal(line.stake, line.kind === "DP" ? reference.dp :
            top.includes(calculateSutta(panel)) ? reference.topSp : reference.otherSp)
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
assert.equal(blocks.at(-1), "Total - ₹6660")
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
