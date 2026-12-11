const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
require('../research/dp_panel_v3/ts-loader.cjs')
const { buildCombinedAnalysis } = require('../src/lib/combined-prediction.ts')
const { buildPanelTypeForecaster, combinedDpMass } = require('../src/lib/combined-panel-type.ts')
const { getRecordISODate } = require('../src/lib/db.ts')
const { historicalCutoffISO } = require('../src/lib/prediction-contract.ts')
const { ALL_PANELS, isDoublePanel, isTriple } = require('../src/lib/predictor/panel-utils.ts')

const [start, end, ...ledgerPaths] = process.argv.slice(2)
assert(/^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end,
  'Usage: node scripts/score-v2-panel-type.cjs START END [RAW_LEDGER.jsonl ...]')

const archive = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-02/market-sync-source.json.gz')))
const legal = new Set(ALL_PANELS)
const markets = Object.fromEntries(Object.entries(archive.markets).map(([market, rows]) => [market,
  new Map(rows.filter(row => legal.has(row.openPanel) && legal.has(row.closePanel))
    .map(row => [getRecordISODate(row), row]).filter(([date]) => date).sort(([a], [b]) => a.localeCompare(b))),
]))
const dates = [...new Set(Object.values(markets).flatMap(rows => [...rows.keys()]))].sort()
const kind = panel => isTriple(panel) ? 'TP' : isDoublePanel(panel) ? 'DP' : 'SP'
const ledger = new Map(ledgerPaths.flatMap(path => readFileSync(path, 'utf8').trim().split(/\r?\n/).map(line => {
  const row = JSON.parse(line)
  return [`${row.market}|${row.date}`, row]
})))

const phases = ['open', 'closeBeforeOpen', 'closeAfterOpen']
const totals = Object.fromEntries(phases.map(phase => [phase, {
  panels: 0, triples: 0, dp: 0, correct: 0, dpPicks: 0, dpHits: 0, minDp: 1, maxDp: 0,
  brier: { fixed: 0, raw: 0, calibrated: 0 },
  logLoss: { fixed: 0, raw: 0, calibrated: 0 },
}]))
function score(phase, actual, raw, forecast) {
  const result = totals[phase]
  if (actual === 'TP') {
    result.triples++
    return
  }
  const outcome = Number(actual === 'DP')
  result.panels++
  result.dp += outcome
  result.correct += Number(forecast.favored === actual)
  result.dpPicks += Number(forecast.favored === 'DP')
  result.dpHits += Number(forecast.favored === 'DP' && outcome === 1)
  result.minDp = Math.min(result.minDp, forecast.dpProbability)
  result.maxDp = Math.max(result.maxDp, forecast.dpProbability)
  for (const [name, p] of Object.entries({ fixed: 0.25, raw, calibrated: forecast.dpProbability })) {
    assert(p > 0 && p < 1)
    result.brier[name] += (p - outcome) ** 2
    result.logLoss[name] -= outcome ? Math.log(p) : Math.log1p(-p)
  }
}

for (const target of dates) {
  if (target < start || target > end) continue
  const date = new Date(`${target}T12:00:00+05:30`)
  const cutoff = historicalCutoffISO(target)
  const prior = Object.fromEntries(Object.entries(markets).map(([market, rows]) =>
    [market, [...rows].filter(([day]) => day >= cutoff && day < target).map(([, row]) => row)]))
  for (const [market, rows] of Object.entries(markets)) {
    const actual = rows.get(target)
    if (!actual || prior[market].length < 180) continue
    const history = { market, rows: prior[market] }
    const beforeOpen = buildPanelTypeForecaster(prior, target, actual.day, null, history)
    const afterOpen = buildPanelTypeForecaster(prior, target, actual.day, actual.openPanel, history)
    const openKind = kind(actual.openPanel)
    const closeKind = kind(actual.closePanel)
    let raw, forecasts
    if (ledgerPaths.length) {
      const saved = ledger.get(`${market}|${target}`)
      if (!saved) continue
      assert.equal(saved.open, openKind)
      assert.equal(saved.close, closeKind)
      raw = saved.raw
      forecasts = [beforeOpen('open', raw[0]), beforeOpen('close', raw[1]), afterOpen('close', raw[2])]
    } else {
      const options = { includePanelProbabilities: true, includePanelTypeForecast: true }
      const before = buildCombinedAnalysis(market, prior[market], prior, date, null, null, options)
      const after = buildCombinedAnalysis(market, prior[market], prior, date, null, actual.openPanel, options)
      if (before.status !== 'ready' || after.status !== 'ready') continue
      assert.equal(before.targetDate, target)
      assert.equal(after.targetDate, target)
      const sides = [before.open, before.close, after.close]
      raw = sides.map(side => combinedDpMass(side.panelProbabilities))
      forecasts = sides.map(side => side.panelType)
      assert.deepEqual(forecasts, [beforeOpen('open', raw[0]), beforeOpen('close', raw[1]), afterOpen('close', raw[2])])
      assert.deepEqual(before.open.panelType, after.open.panelType)
    }
    for (const [index, phase] of phases.entries()) {
      score(phase, index === 0 ? openKind : closeKind, raw[index], forecasts[index])
    }
  }
}

for (const result of Object.values(totals)) {
  assert(result.panels > 0, 'No scorable SP/DP outcomes')
  for (const metric of [result.brier, result.logLoss]) {
    for (const key of Object.keys(metric)) metric[key] = Number((metric[key] / result.panels).toFixed(6))
  }
}
console.log(JSON.stringify({ start, end, ...totals }, null, 2))
