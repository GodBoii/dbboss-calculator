const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
require('../dp_panel_v3/ts-loader.cjs')
const { buildCombinedAnalysis } = require('../../src/lib/combined-prediction.ts')
const { buildPanelTypeForecaster, combinedDpMass } = require('../../src/lib/combined-panel-type.ts')
const { POOLED_ANALYSIS_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { ALL_PANELS, calculateSutta } = require('../../src/lib/predictor/panel-utils.ts')

const [source, start, end] = process.argv.slice(2)
assert(source && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end,
  'Usage: node research/dp_v2_patterns/replay.cjs CHARTS.json.gz START END [--all-markets] [--dp-open-only]')

const { charts } = JSON.parse(gunzipSync(readFileSync(source)))
const legal = new Set(ALL_PANELS)
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const markets = [...POOLED_ANALYSIS_MARKETS, 'Supreme Day']
if (process.argv.includes('--all-markets')) markets.push('Supreme Night')
const records = Object.fromEntries(markets.map(market => {
  const dated = new Map()
  for (const [iso, openPanel, closePanel] of charts[market]) {
    if (!openPanel || !closePanel) continue
    assert(legal.has(openPanel) && legal.has(closePanel), `${market} ${iso}: invalid panel`)
    const monday = new Date(`${iso}T00:00:00Z`)
    assert.equal(monday.toISOString().slice(0, 10), iso)
    const day = weekdays[monday.getUTCDay()]
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
    const dateRangeStart = monday.toISOString().slice(0, 10).split('-').reverse().join('/')
    const openSutta = calculateSutta(openPanel)
    const closeSutta = calculateSutta(closePanel)
    const record = { id: `${market}|${iso}`, market, day, dateRangeStart, dateRangeEnd: iso, openPanel,
      closePanel, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}`, savedAt: 0 }
    if (dated.has(iso)) assert.deepEqual(dated.get(iso), record)
    dated.set(iso, record)
  }
  return [market, dated]
}))

const options = { includePanelProbabilities: true, includePanelTypeForecast: true }
const dpOpenOnly = process.argv.includes('--dp-open-only')
const dates = [...new Set(Object.values(records).flatMap(rows => [...rows.keys()]))].sort()
for (const iso of dates) {
  if (iso < start || iso > end) continue
  const date = new Date(`${iso}T12:00:00+05:30`)
  const past = Object.fromEntries(markets.map(market => [market,
    [...records[market]].filter(([day]) => day < iso).map(([, row]) => row)]))
  const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(market => [market, past[market]]))
  for (const market of markets) {
    const actual = records[market].get(iso)
    if (!actual || past[market].length < 180) continue
    if (dpOpenOnly && new Set(actual.openPanel).size !== 2) continue
    const before = buildCombinedAnalysis(market, past[market], pool, date, null, null, options)
    const after = buildCombinedAnalysis(market, past[market], pool, date, null, actual.openPanel, options)
    assert.equal(before.status, 'ready', `${market} ${iso}: ${before.reason ?? ''}`)
    assert.equal(after.status, 'ready', `${market} ${iso}: ${after.reason ?? ''}`)
    assert.equal(before.targetDate, iso)
    assert.equal(after.targetDate, iso)
    assert.deepEqual(before.open.panelType, after.open.panelType)
    const phases = [before.open, before.close, after.close]
    const raw = phases.map(phase => combinedDpMass(phase.panelProbabilities))
    const beforeBaseline = buildPanelTypeForecaster(pool, iso, actual.day, null)
    const afterBaseline = buildPanelTypeForecaster(pool, iso, actual.day, actual.openPanel)
    console.log(JSON.stringify({ date: iso, market, open: actual.openPanel, close: actual.closePanel,
      baseline: [beforeBaseline('open', raw[0]), beforeBaseline('close', raw[1]), afterBaseline('close', raw[2])]
        .map(phase => phase.dpProbability),
      production: phases.map(phase => phase.panelType.dpProbability), raw }))
  }
}
