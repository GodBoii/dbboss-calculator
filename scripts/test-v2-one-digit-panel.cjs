const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const { gunzipSync } = require('node:zlib')
require('../research/dp_panel_v3/ts-loader.cjs')
const { predictPanelOpenDigit } = require('../src/lib/one-digit-open-panel.ts')
const model = require('../src/lib/one-digit-open-panel-fit.json')
const fixtures = require('./fixtures/open-digit-panel-likelihood.json')

const bytes = readFileSync('backtest_reports/2026-12-08/digit-charts-through-dec07.json.gz')
assert.equal(createHash('sha256').update(bytes).digest('hex'), model.chartSha256)
const charts = JSON.parse(gunzipSync(bytes)).charts
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const records = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market, rows.map(([date, openPanel, closePanel]) => {
  const monday = new Date(`${date}T00:00:00Z`)
  const weekday = monday.getUTCDay()
  monday.setUTCDate(monday.getUTCDate() - (weekday + 6) % 7)
  return { market, dateRangeStart: monday.toISOString().slice(0, 10).split('-').reverse().join('/'),
    dateRangeEnd: date, day: days[weekday], openPanel, closePanel }
})]))

test('V2 Open digit matches the final Python fit on each held-out panel', () => {
  assert.equal(fixtures.length, 130)
  let changes = 0
  for (const row of fixtures) {
    const proposed = predictPanelOpenDigit(row.market, row.date, records, row.probabilities)
    assert.equal(proposed ?? row.baseline, row.expected, `${row.market} ${row.date}`)
    changes += Number(row.baseline !== row.expected)
  }
  assert(changes > 0, 'Fixture must exercise the calibrated route')
})

test('the route needs an eligible peer and ignores target/future panels', () => {
  const fixture = fixtures.find(row => row.market === 'Kalyan' && row.expected !== row.baseline)
  assert(fixture)
  const { market, date, probabilities, expected } = fixture
  assert.equal(predictPanelOpenDigit(market, date, records, probabilities), expected)
  const own = records[market].filter(row => row.dateRangeEnd < date)
  const peerFree = Object.fromEntries(Object.entries(records).map(([name, rows]) => [name,
    rows.filter(row => row.dateRangeEnd < date)]))
  assert.equal(predictPanelOpenDigit(market, date, peerFree, probabilities), null)
  assert.equal(predictPanelOpenDigit(market, date, { ...records, [market]: own }, probabilities), expected)
  assert.equal(predictPanelOpenDigit(market, '2026-11-26', records, probabilities), null)
})
