const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const { fixtures, ...calibration } = require("../backtest_reports/2026-12-04/panel-top40-open-rank-band-calibration.json")
const { fixtures: dpFixtures, ...dpCalibration } = require("../backtest_reports/2026-12-04/panel-dp20-rank-band-calibration.json")

const rankBandDigest = createHash("sha256").update(JSON.stringify(calibration)).digest("hex")
const dpRankBandDigest = createHash("sha256").update(JSON.stringify(dpCalibration)).digest("hex")
const index = new Map(ALL_PANELS.map((panel, i) => [panel, i]))
const kinds = ALL_PANELS.map(panel => new Set(panel).size)

function rankBand(probabilities, production, date, model, top = []) {
  const { startsOn, width, strength, keep, rates } = model
  if (date < startsOn) return undefined
  assert(probabilities.length === ALL_PANELS.length && probabilities.every(value => value > 0 && Number.isFinite(value)))
  const dpOnly = top.length > 0
  const budget = dpOnly ? 20 : 40
  assert(production.length === budget && new Set(production).size === budget && production.every(panel => index.has(panel)))
  if (dpOnly) assert(production.every(panel => kinds[index.get(panel)] === 2 && !top.includes(panel)))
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
  if (dpOnly) production.forEach((panel, rank) => { scores[index.get(panel)] += 0.5 * (1 - 0.8 * rank / (budget - 1)) })
  const tail = ALL_PANELS.filter(panel => !locked.has(panel) && (!dpOnly || (kinds[index.get(panel)] === 2 && !top.includes(panel))))
    .sort((a, b) => scores[index.get(b)] - scores[index.get(a)] || index.get(a) - index.get(b)).slice(0, budget - keep)
  return [...locked, ...tail]
}

const rankBandOpen = (probabilities, production, date) => rankBand(probabilities, production, date, calibration)
const rankBandDp = (probabilities, production, top, date) => rankBand(probabilities, production, date, dpCalibration, top)

module.exports = { rankBandOpen, rankBandDp, rankBandDigest, dpRankBandDigest, fixtures, dpFixtures }
