const assert = require("node:assert/strict")
const { test } = require("node:test")
const { contexts, study } = require("./study-panel-top40-context-allocation.cjs")

const ordered = Array.from({ length: 40 }, (_, index) => index)
const experts = Object.fromEntries(["sp30", "sp15", "full40", "local", "recent", "pooled"].map(name => [name, ordered]))
const hits = Object.fromEntries(["sp30", "sp28", "sp26", "sp24", "sp22", "proportional40", "merged60"].map(name => [name, 0]))
const sample = (date, index, wins = 0) => ({ market: `Market${index}`, date, actual: [0, 3],
  open: { experts, hits: { ...hits, sp28: wins }, kind: 3 }, known: { experts } })

test("Open contexts exclude the target Open result", () => {
  const row = sample("2026-07-01", 1)
  assert.deepEqual(contexts(row, "open"), contexts({ ...row, actual: [219, 20] }, "open"))
})

test("other results on the same date only train later forecasts", () => {
  const rows = Array.from({ length: 25 }, (_, i) => sample("2026-07-01", i, 1))
  rows.push(sample("2026-07-02", 1, 1))
  const result = study(rows, "open").candidates.find(rule => rule.scope === "support" && rule.support === 20)
  assert.equal(result.periods.development.reallocated, 1)
  assert.equal(result.periods.development.hits, 1)
})
