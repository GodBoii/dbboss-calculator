const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const model = require("../backtest_reports/2026-12-04/panel-top40-digit-guidance-calibration.json")

const pairs = Array.from({ length: 10 }, (_, a) => Array.from({ length: 9 - a }, (_, i) => [a, i + a + 1])).flat()
const index = new Map(ALL_PANELS.map((panel, i) => [panel, i]))
const pairMasks = pairs.map(pair => ALL_PANELS.map(panel => pair.every(digit => !panel.includes(String(digit)))))
const digitGuidanceDigest = createHash("sha256").update(JSON.stringify(model)).digest("hex")

function absenceGuidance(phase, date, market, probabilities, production, legacy) {
  if (date < model.startsOn || !["open", "close_known"].includes(phase)) return undefined
  assert(probabilities.length === 220 && probabilities.every(value => value > 0 && Number.isFinite(value)))
  const rule = model[phase === "open" ? "open" : "known"]
  const offsets = rule.offsets[market] ?? rule.offsets.__pooled__
  const mass = pairMasks.map(mask => probabilities.reduce((sum, value, i) => sum + (mask[i] ? value : 0), 0))
  const choose = values => values.indexOf(Math.max(...values))
  const reference = choose(mass)
  const calibrated = choose(mass.map((value, i) => value + offsets[i]))
  const logits = probabilities.map((value, i) => Math.log(value) + (pairMasks[calibrated][i] ? rule.weight : 0))
  function rerank(base, keep, accept) {
    const locked = new Set(base.slice(0, keep))
    const rest = ALL_PANELS.filter(panel => !locked.has(panel) && accept(panel))
      .sort((a, b) => logits[index.get(b)] - logits[index.get(a)] || index.get(a) - index.get(b))
    return [...locked, ...rest.slice(0, base.length - keep)]
  }
  const top = new Set(legacy.slice(0, 10))
  return { reference: pairs[reference], calibrated: pairs[calibrated], panel40: rerank(production, 32, () => true),
    ...(phase === "open" ? { sp30: rerank(legacy.slice(10, 40), 26, panel => new Set(panel).size === 3 && !top.has(panel)) } : {}) }
}

module.exports = { absenceGuidance, digitGuidanceDigest, model, pairs }
