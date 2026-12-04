require("../research/dp_panel_v3/ts-loader.cjs")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { getRecordISODate } = require("../src/lib/db.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
const { ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")

const index = new Map(ALL_PANELS.map((panel, position) => [panel, position]))
const kind = panel => new Set(panel).size

function allocate(forecast, spCount, dpCount) {
  const selected = new Set(forecast.panelPicks.map(pick => pick.panel))
  const full = forecast.rankedPanels.map(pick => pick.panel)
  for (const [type, limit, preferred] of [[3, spCount, forecast.spPicks], [2, dpCount, forecast.dpPicks]]) {
    const eligible = [...new Set([...preferred.map(pick => pick.panel), ...full])]
      .filter(panel => kind(panel) === type && !selected.has(panel))
    for (const panel of eligible.slice(0, limit)) selected.add(panel)
  }
  return [...selected]
}

function panelExperts(result, side, market, history) {
  const date = result.targetDate
  const cutoff = historicalCutoffISO(date)
  const eligibleHistory = name => (history[name] ?? []).filter(row => {
    const day = getRecordISODate(row)
    return day && day >= cutoff && day < date && index.has(row.openPanel) && index.has(row.closePanel)
  }).sort((a, b) => getRecordISODate(a).localeCompare(getRecordISODate(b)))
  const own = eligibleHistory(market)
  const peers = POOLED_ANALYSIS_MARKETS.filter(name => name !== market).flatMap(eligibleHistory)
  const forecast = result[side]
  const panelField = side === "open" ? "openPanel" : "closePanel"
  const frequency = rows => {
    const counts = Array(ALL_PANELS.length).fill(0)
    for (const row of rows) counts[index.get(row[panelField])]++
    return counts
  }
  const long = frequency(own)
  const recent = frequency(own.slice(-180))
  const weekday = frequency(own.filter(row => row.day === result.prediction.analysisDayName))
  const pooled = frequency(peers)
  const rank = score => [...ALL_PANELS].sort((a, b) => score(index.get(b)) - score(index.get(a)) || index.get(a) - index.get(b))
  const full = forecast.rankedPanels.map(pick => pick.panel)
  const specialist = [...new Set([...forecast.panelPicks.map(pick => pick.panel), ...full])]
  const rankMap = order => new Map(order.map((panel, position) => [panel, position]))
  const specialistRanks = rankMap(specialist)
  const lists = { full40: full.slice(0, 40), proportional40: allocate(forecast, 20, 10) }
  for (const sp of [15, 22, 24, 26, 28, 30]) lists[`sp${sp}`] = allocate(forecast, sp, 30 - sp)
  for (const [name, score] of Object.entries({
    pooled: i => pooled[i], local: i => long[i] + weekday[i] + 0.12 * pooled[i], recent: i => 2 * recent[i] + 0.12 * pooled[i],
  })) {
    const order = rank(score)
    const ranks = rankMap(order)
    lists[name] = order.slice(0, 40)
    lists[`${name}Blend`] = rank(i => -ranks.get(ALL_PANELS[i]) - specialistRanks.get(ALL_PANELS[i])).slice(0, 40)
  }
  return lists
}

module.exports = { allocate, panelExperts }
