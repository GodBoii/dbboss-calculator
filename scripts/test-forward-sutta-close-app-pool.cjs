const assert = require("node:assert/strict")
const test = require("node:test")
const { score } = require("./forward-sutta-close-app-pool.cjs")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")

const date = "2026-12-05"
const cutoff = `${date}T06:00:00Z`
const row = { market: "Sridevi", date, cutoff, channel: "close_pre",
  baseline: [0, 1, 2, 3, 4], candidate: [5, 6, 7, 8, 9] }
const timestamps = { capturedAt: `${date}T05:00:00Z`, recordedAt: `${date}T05:00:01Z` }
const app = { ...timestamps, protocol: { model: "close-offsets-app-pool", pool: POOLED_ANALYSIS_MARKETS },
  forecasts: [row] }
const reference = { ...timestamps, protocol: { policies: { close_pre: "equal_one_and_seven_draw_offsets" } },
  forecasts: [{ ...row, candidate: [0, 1, 2, 3, 4] }] }

test("unpublished outcomes and differing V2 sets stay outside the paired result", () => {
  assert.equal(score(app, reference, {}).pending, 1)
  const paired = score(app, reference, { Sridevi: [[date, "147", "348"]] })
  assert.equal(paired.compared, 1)
  assert.equal(paired.appOnlyHits, 1)

  const disagreeing = { ...reference, forecasts: [{ ...row, baseline: [0, 1, 2, 3, 5] }] }
  const result = score(app, disagreeing, {})
  assert.equal(result.pending, 0)
  assert.deepEqual(result.unmatched, [`Sridevi|${date}`])
})

test("registries reject elapsed cutoffs and duplicate forecast rows", () => {
  assert.throws(() => score({ ...app, recordedAt: cutoff }, reference, {}), /after its cutoff/)
  assert.throws(() => score({ ...app, forecasts: [row, row] }, reference, {}), /duplicate forecast/i)
})
