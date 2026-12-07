const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
require('../research/dp_panel_v3/ts-loader.cjs')
const { buildCombinedAnalysis } = require('../src/lib/combined-prediction.ts')
const { buildAbsentDigitsPredictionFromPanels } = require('../src/lib/absent-digits.ts')
const { buildPresentDigitsPredictionFromPanels } = require('../src/lib/present-digits.ts')
const { bestAppearanceDigit, predictAdaptiveOpenDigit } = require('../src/lib/one-digit-open.ts')
const { ALL_PANELS, calculateSutta } = require('../src/lib/predictor/panel-utils.ts')
const { historicalCutoffISO } = require('../src/lib/prediction-contract.ts')
const { POOLED_ANALYSIS_MARKETS } = require('../src/lib/analysis-markets.ts')

const [source, start, end] = process.argv.slice(2)
assert(source && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end,
  'Usage: node scripts/replay-digit-picks.cjs CHARTS.json.gz START END')
const bytes = readFileSync(source)
const snapshot = JSON.parse(gunzipSync(bytes))
const legal = new Set(ALL_PANELS)
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const charts = Object.fromEntries(Object.entries(snapshot.charts).map(([market, rows]) => {
  const dated = new Map()
  for (const [iso, openPanel, closePanel] of rows) {
    if (!openPanel || !closePanel) continue
    assert(legal.has(openPanel) && legal.has(closePanel), `${market} ${iso}: invalid panels`)
    const monday = new Date(`${iso}T00:00:00Z`)
    assert.equal(monday.toISOString().slice(0, 10), iso)
    const weekday = monday.getUTCDay()
    monday.setUTCDate(monday.getUTCDate() - (weekday + 6) % 7)
    const dateRangeStart = monday.toISOString().slice(0, 10).split('-').reverse().join('/')
    const openSutta = calculateSutta(openPanel)
    const closeSutta = calculateSutta(closePanel)
    const record = { id: `${market}|${iso}`, market, day: weekdays[weekday], dateRangeStart, dateRangeEnd: iso,
      openPanel, closePanel, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}`, savedAt: 0 }
    if (dated.has(iso)) assert.deepEqual(dated.get(iso), record)
    dated.set(iso, record)
  }
  return [market, [...dated.entries()].sort(([a], [b]) => a.localeCompare(b))]
}))

function historiesFor(iso, includeToday = false) {
  const cutoff = historicalCutoffISO(iso)
  return Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market, rows
    .filter(([date]) => date >= cutoff && (date < iso || (includeToday && date === iso)))
    .map(([, record]) => record)]))
}

function forecast(market, iso, histories, knownOpenPanel = null, replay = false) {
  const date = new Date(`${iso}T12:00:00+05:30`)
  const result = buildCombinedAnalysis(market, histories[market], histories, date, null, knownOpenPanel, {
    includeDigitProbabilities: true, includePanelProbabilities: !replay,
    panelPolicy: replay ? 'baseline' : undefined,
  })
  assert.equal(result.status, 'ready', `${market} ${iso}: ${result.reason ?? ''}`)
  assert.equal(result.targetDate, iso)
  return result
}

const replayCache = new Map()
function replayOpen(market, target, available, extraMarket) {
  const key = `${extraMarket}|${market}|${target}`
  if (!replayCache.has(key)) {
    const prior = Object.fromEntries(Object.entries(available).map(([name, rows]) => [name,
      rows.filter(row => row.dateRangeEnd < target)]))
    const result = prior[market].length >= 180 ? forecast(market, target, prior, null, true) : null
    replayCache.set(key, result?.open.appearanceProbabilities ?? null)
  }
  return replayCache.get(key)
}

console.log(JSON.stringify({ source, sha256: createHash('sha256').update(bytes).digest('hex'),
  capturedAt: snapshot.capturedAt, start, end, panels: ALL_PANELS }))
const dates = [...new Set(Object.values(charts).flatMap(rows => rows.map(([date]) => date)))].sort()
const recordsByDate = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market, new Map(rows)]))
for (const iso of dates) {
  if (iso < start || iso > end) continue
  const histories = historiesFor(iso)
  const available = historiesFor(iso, true)
  const date = new Date(`${iso}T12:00:00+05:30`)
  for (const [market, rows] of Object.entries(recordsByDate)) {
    const actual = rows.get(iso)
    if (!actual || histories[market].length < 180) continue
    const extraMarket = POOLED_ANALYSIS_MARKETS.includes(market) ? '' : market
    const pool = extraMarket ? [...POOLED_ANALYSIS_MARKETS, market] : POOLED_ANALYSIS_MARKETS
    const prior = Object.fromEntries(pool.map(name => [name, histories[name]]))
    const sameDay = Object.fromEntries(pool.map(name => [name, name === market ? prior[name] : available[name]]))
    const before = forecast(market, iso, prior)
    const absent = buildAbsentDigitsPredictionFromPanels(market, histories[market], date)
    const present = buildPresentDigitsPredictionFromPanels(market, histories[market], date)
    const openDigit = predictAdaptiveOpenDigit(market, iso, before.open.appearanceProbabilities, sameDay,
      (name, target) => replayOpen(name, target, sameDay, extraMarket))
    const closeDigit = bestAppearanceDigit(before.close.appearanceProbabilities)
    const endpoints = [
      ['open', actual.openPanel, before.open, openDigit],
      ['close', actual.closePanel, before.close, closeDigit],
    ]
    for (const [side, panel, model, single] of endpoints) {
      console.log(JSON.stringify({ date: iso, market, side, panel,
        baseline: { present: model.presentDigits, absent: model.absentDigits, single },
        v1: { present: present[side].predictedDigits, absent: absent[side].candidateAvoidDigits,
          call: absent[side].status === 'CALL' },
        distribution: model.panelProbabilities }))
    }
  }
}
