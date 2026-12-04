const assert = require("node:assert/strict")
const test = require("node:test")
const { eligibleCutoff } = require("./watch-sutta-top5.cjs")

test("Sutta batches use their earliest eligible publication deadline", () => {
  assert.equal(eligibleCutoff({ forecasts: [
    { cutoff: "2026-12-06T00:00:00+05:30" },
    { cutoff: "2026-12-05T19:50:00+05:30" },
  ] }), Date.parse("2026-12-05T19:50:00+05:30"))
  assert.throws(() => eligibleCutoff({ forecasts: [] }), /no forecasts/)
  assert.throws(() => eligibleCutoff({ forecasts: [{ cutoff: "unknown" }] }), /invalid deadline/)
})
