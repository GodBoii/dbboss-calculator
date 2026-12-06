const assert = require("node:assert/strict")
const { test } = require("node:test")
const { rankBandOpen, rankBandDp, fixtures, dpFixtures } = require("./panel-top40-rank-band.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

test("matches the frozen Python selection and protects the first 32 picks", () => {
  for (const { probabilities, base, expected } of fixtures) {
    const production = base.map(i => ALL_PANELS[i])
    const observed = rankBandOpen(probabilities, production, "2026-12-06")
    assert.equal(new Set(observed).size, 40)
    assert.deepEqual(observed.slice(0, 32), production.slice(0, 32))
    assert.deepEqual(observed, expected.map(i => ALL_PANELS[i]))
    assert.equal(rankBandOpen(probabilities, production, "2026-12-04"), undefined)
  }
})

test("frozen DP picks match Python and remain disjoint from Top 10", () => {
  for (const { probabilities, base, top, expected } of dpFixtures) {
    const production = base.map(i => ALL_PANELS[i])
    const main = top.map(i => ALL_PANELS[i])
    const picks = rankBandDp(probabilities, production, main, "2026-12-06")
    assert.equal(new Set([...picks, ...main]).size, 30)
    assert.deepEqual(picks.slice(0, 10), production.slice(0, 10))
    assert.deepEqual(picks, expected.map(i => ALL_PANELS[i]))
    assert.equal(rankBandDp(probabilities, production, main, "2026-12-05"), undefined)
  }
})
