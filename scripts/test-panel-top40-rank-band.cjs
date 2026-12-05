const assert = require("node:assert/strict")
const { test } = require("node:test")
const { rankBandOpen, fixtures } = require("./panel-top40-rank-band.cjs")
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
