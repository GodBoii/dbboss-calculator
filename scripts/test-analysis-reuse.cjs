const assert = require("node:assert/strict")
const { test } = require("node:test")
require("../research/dp_panel_v3/ts-loader.cjs")
const { markets } = require("../backtest_reports/2026-10-18/reliability/source.json")
const { buildAbsentDigitsPredictionFromPanels } = require("../src/lib/absent-digits.ts")
const { reportSlot } = require("../src/lib/analysis-report-cache.ts")

test("reused forecasts isolate callers and invalidate on corrections within the same history array", () => {
  const rows = structuredClone(markets.Kalyan)
  const predict = () => buildAbsentDigitsPredictionFromPanels("Kalyan", rows, new Date("2026-10-18T06:30Z"))
  const first = predict()
  const expected = structuredClone(first)
  first.open.digitProbabilities[0].appearanceProbability = -1
  assert.deepEqual(predict(), expected)
  const last = rows.at(-1)
  const original = last.openPanel
  last.openPanel = original === "123" ? "456" : "123"
  assert.notDeepEqual(predict().open, expected.open)
  last.openPanel = original
  assert.deepEqual(predict(), expected)
})

test("worker reports distinguish modes, counts and pooled inputs while ignoring refresh timestamps", async () => {
  const entries = new Map()
  globalThis.self = { location: new URL("https://example.test/worker.js") }
  globalThis.caches = { open: async () => ({
    match: async url => entries.get(url.href)?.clone(),
    put: async (url, response) => entries.set(url.href, response),
  }) }
  try {
    const records = structuredClone(markets.Sridevi.slice(-10))
    const other = structuredClone(markets.Kalyan.slice(-10))
    const request = { market: "Sridevi", records, allMarkets: { Sridevi: records, Kalyan: other }, copyCount: 5 }
    const report = { kind: "ready", backtest: null, accuracy: null }
    const slot = await reportSlot(request, "v1")
    assert.equal(slot.report, null)
    await slot.save(report)
    records[0].savedAt++
    assert.deepEqual((await reportSlot(request, "v1")).report, report)
    assert.equal((await reportSlot(request, "panel")).report, null)
    assert.equal((await reportSlot({ ...request, copyCount: 6 }, "v1")).report, null)
    other[0].closePanel = ""
    assert.equal((await reportSlot(request, "v1")).report, null)
    globalThis.caches.open = async () => { throw new Error("Storage unavailable") }
    assert.equal(await reportSlot(request, "v1"), null)
  } finally {
    delete globalThis.caches
    delete globalThis.self
  }
})
