const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const { fixtures, ...calibration } = require("../backtest_reports/2026-12-04/panel-top40-open-rank-band-calibration.json")

const rankBandDigest = createHash("sha256").update(JSON.stringify(calibration)).digest("hex")
const index = new Map(ALL_PANELS.map((panel, i) => [panel, i]))
const kinds = ALL_PANELS.map(panel => new Set(panel).size)

function rankBandOpen(probabilities, production, date) {
  const { startsOn, width, strength, keep, rates } = calibration
  if (date < startsOn) return undefined
  assert(probabilities.length === ALL_PANELS.length && probabilities.every(value => value > 0 && Number.isFinite(value)))
  assert(production.length === 40 && new Set(production).size === 40 && production.every(panel => index.has(panel)))
  const available = new Set(production)
  const locked = new Set(production.slice(0, keep))
  const bandCount = Math.ceil(ALL_PANELS.length / width)
  const scores = Array(ALL_PANELS.length)
  for (const kind of [1, 2, 3]) {
    const panels = ALL_PANELS.map((_, i) => i).filter(i => kinds[i] === kind)
    panels.sort((a, b) => probabilities[b] - probabilities[a] || a - b)
    panels.forEach((panel, rank) => {
      const band = (kind - 1) * 2 * bandCount + Number(available.has(ALL_PANELS[panel])) * bandCount + Math.floor(rank / width)
      scores[panel] = (1 - strength) * Math.log(probabilities[panel]) + strength * Math.log(rates[band])
    })
  }
  const tail = ALL_PANELS.filter(panel => !locked.has(panel))
    .sort((a, b) => scores[index.get(b)] - scores[index.get(a)] || index.get(a) - index.get(b)).slice(0, 40 - keep)
  return [...locked, ...tail]
}

module.exports = { rankBandOpen, rankBandDigest, fixtures }
