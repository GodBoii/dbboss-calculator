const test = require("node:test")
const assert = require("node:assert/strict")
const { ticket } = require("./game-ladder.cjs")
const { ALL_PANELS: panels } = require("../src/lib/predictor/panel-utils.ts")
const { OPEN_BATCHES, top30Dp, repeatedDp } = require("../src/lib/repeated-dp.ts")

test("Open DP order and cutoff match the WhatsApp ticket", () => {
  const dp = panels.filter(p => new Set(p).size === 2).slice(5, 25).reverse()
  const row = { market: "Sridevi", panels, dp, suttas: [0,1,2,3,4,5,6,7,8,9], present: [1,2], absent: [3,4] }
  const expected = ticket(row, "30+30+30").lines.find(line => line.kind === "DP").picks
  assert.deepEqual(top30Dp(dp, panels), expected)
  assert.throws(() => top30Dp(dp, dp), /Incomplete/)
})

test("count distinct markets, omit singles and sort ties by patta", () => {
  assert.deepEqual(repeatedDp({
    A: ["110","110","112","880","990"], B: ["110","112","880","990"],
    C: ["110","990","889"], D: ["990"],
  }), [
    { panel: "990", markets: ["A","B","C","D"] },
    { panel: "110", markets: ["A","B","C"] },
    { panel: "112", markets: ["A","B"] },
    { panel: "880", markets: ["A","B"] },
  ])
  assert.deepEqual(repeatedDp({ A: ["110"], B: ["112"] }), [])
  assert.deepEqual(OPEN_BATCHES.map(batch => batch.markets.length), [3,3,3,4])
  assert.ok(OPEN_BATCHES.slice(2).every(batch => batch.markets.includes("Milan Night")))
})
