const assert = require("node:assert/strict")
const { test } = require("node:test")
const { compare } = require("./study-panel-top40-parity.cjs")

test("pairs candidate and legacy hits and attributes only legacy-only hits to lost kinds", () => {
  const row = (kind, sp30, merged60) => ({ known: { kind, hits: { sp30, merged60 } } })
  const data = [row(2, 0, 1), row(3, 1, 0), row(3, 1, 1), row(1, 0, 0)]
  assert.deepEqual(compare(data, "known", item => item.known.hits.sp30), {
    draws: 4, hits: 2, legacyHits: 2, wins: 1, losses: 1, gapHits: 0,
    lossesByKind: { SP: 0, DP: 1, triple: 0 },
  })
})
