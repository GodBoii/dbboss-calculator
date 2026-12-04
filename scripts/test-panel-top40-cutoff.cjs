const assert = require("node:assert/strict")
const { test } = require("node:test")
const { swapCutoff } = require("./study-panel-top40-cutoff.cjs")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

const original = Array.from({ length: 40 }, (_, index) => index)
const candidates = [60, 61, 62, 63]

test("only the movable tail can be swapped and each incoming panel needs votes", () => {
  const observed = swapCutoff(original, [candidates, [60, 61]], { swaps: 4, minVotes: 2, keepKind: false })
  assert.deepEqual(observed.slice(0, 36), original.slice(0, 36))
  assert.equal(new Set(observed).size, 40)
  assert.deepEqual(observed.filter(panel => !original.includes(panel)), [60, 61])
})

test("kind-preserving swaps keep the exact kind counts", () => {
  const kind = index => new Set(ALL_PANELS[index]).size
  const counts = list => list.map(kind).sort((a, b) => a - b)
  const observed = swapCutoff(original, [candidates, candidates], { swaps: 8, minVotes: 1, keepKind: true })
  assert.deepEqual(counts(observed), counts(original))
  assert.deepEqual(observed.slice(0, 32), original.slice(0, 32))
})
