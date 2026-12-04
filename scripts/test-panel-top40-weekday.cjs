const assert = require("node:assert/strict")
const { test } = require("node:test")
const { study, weekPart } = require("./study-panel-top40-weekday.cjs")

test("Thursday and Friday use different comparisons on their draw dates", () => {
  assert.equal(weekPart("2026-12-03"), "monday_to_thursday")
  assert.equal(weekPart("2026-12-04"), "friday_to_sunday")
  const row = (date, fitted40) => ({ date, market: "Example", close: { hits: { fitted40, full40: 0 } },
    known: { hits: { sp30: 0, fitted40, full40: 0, sp28: 1 } } })
  const result = study([row("2026-12-03", 1), row("2026-12-04")])
  assert.equal(result.monday_to_thursday.fitted.extension.wins, 1)
  assert.equal(result.friday_to_sunday.fitted.extension.draws, 0)
  assert.equal(result.friday_to_sunday.fewerSP.extension.wins, 1)
})
