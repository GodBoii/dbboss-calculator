const assert = require("node:assert/strict")
const { test } = require("node:test")
const { absenceGuidance, model, pairs } = require("./panel-top40-digit-guidance.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

test("frozen absence-guided copies match Python and remain disjoint", () => {
  const panels = indices => indices.map(i => ALL_PANELS[i])
  for (const phase of ["open", "close_known"]) {
    const context = model[phase === "open" ? "open" : "known"]
    for (const fixture of context.fixtures) {
      const top = panels(fixture.top)
      const args = [fixture.market, fixture.probability, panels(fixture.base), [...top, ...panels(fixture.sp)]]
      const prediction = absenceGuidance(phase, model.startsOn, ...args)
      assert.deepEqual(prediction.calibrated, pairs[fixture.pair])
      assert.deepEqual(prediction.panel40, panels(fixture.expected40))
      assert.equal(new Set(prediction.panel40).size, 40)
      if (phase === "open") {
        assert.deepEqual(prediction.sp30, panels(fixture.expectedSp))
        assert.equal(new Set([...top, ...prediction.sp30]).size, 40)
      }
      assert.equal(absenceGuidance(phase, context.trainingThrough, ...args), undefined)
    }
  }
})
