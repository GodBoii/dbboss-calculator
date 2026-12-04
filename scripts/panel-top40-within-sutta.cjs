const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { getRecordISODate } = require("../src/lib/db.ts")
const { ALL_PANELS, calculateSutta } = require("../src/lib/predictor/panel-utils.ts")

const index = new Map(ALL_PANELS.map((panel, position) => [panel, position]))
const group = panel => calculateSutta(panel) * 3 + new Set(panel).size - 1

function weekdayWithinSutta(result, market, histories, experts) {
  const target = result.targetDate
  const oldest = new Date(Date.parse(`${target}T00:00:00Z`) - 730 * 86400000).toISOString().slice(0, 10)
  const historical = rows => rows.filter(row => {
    const date = getRecordISODate(row)
    return date && date >= oldest && date < target && index.has(row.openPanel) && index.has(row.closePanel)
  })
  const local = historical(histories[market] ?? [])
  if (local.length < 180) return undefined
  const peers = Object.entries(histories).filter(([name]) => name !== market).flatMap(([, rows]) => historical(rows))
  const counts = (rows, start) => {
    const totals = Array(ALL_PANELS.length).fill(start)
    for (const row of rows) totals[index.get(row.openPanel)]++
    return totals
  }
  const pooled = counts(peers, 1)
  const pooledTotal = pooled.reduce((sum, value) => sum + value, 0)
  const overall = counts(local, 0).map((value, i) => value + 180 * pooled[i] / pooledTotal)
  const overallTotal = overall.reduce((sum, value) => sum + value, 0)
  const weekly = counts(local.filter(row => row.day === result.prediction.analysisDayName), 0)
  const base = experts.sp30
  const order = [...new Set([...base, ...experts.full40, ...experts.proportional40, ...experts.localBlend, ...experts.recentBlend])]
  const fixed = new Set(base.slice(0, 32))
  const ranked = order.map((panel, rank) => {
    const i = index.get(panel)
    return { panel, i, score: -rank / 40 + 0.75 * Math.log(weekly[i] + 120 * overall[i] / overallTotal) }
  }).filter(row => !fixed.has(row.panel)).sort((a, b) => b.score - a.score || a.i - b.i)
  const picks = [...fixed]
  for (const panel of base.slice(32)) {
    const rank = ranked.findIndex(candidate => group(candidate.panel) === group(panel))
    assert(rank >= 0)
    picks.push(ranked.splice(rank, 1)[0].panel)
  }
  return picks
}

module.exports = { weekdayWithinSutta }
