const assert = require("node:assert/strict")
const { test } = require("node:test")
const { report } = require("./study-panel-top40-transfer.cjs")

test("reports the same cohort against both benchmarks independently", () => {
  const row = (date, production40, merged60, challenger) => {
    const result = { kind: 2, hits: { production40, merged60, learnedCutoff40: challenger, weekdaySutta40: challenger } }
    return { date, market: "Market A", open: result, known: result }
  }
  const results = report([row("2026-04-01", 0, 1, 1), row("2026-05-01", 1, 1, 0), row("2026-05-05", 0, 1, 1)])
  const learned = results.known.all.learnedCutoff40
  assert.equal(learned.versus60.draws, 3)
  assert.equal(learned.versus60.gapHits, -1)
  assert.equal(learned.versus40.gapHits, 1)
  assert.equal(results.open.months["2026-04"].weekdaySutta40.versus60.gapHits, 0)
})
