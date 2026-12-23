// Pass the 2024–25 DP Open and 2026 full replay JSONL files, in any shard order.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
require('../dp_panel_v3/ts-loader.cjs')
const { matchesCloseDpPattern, panelTypeDisplay } = require('../../src/lib/panel-type-display.ts')

function forecast(dpProbability) {
  return { dpProbability, favored: dpProbability > 0.5 ? 'DP' : 'SP' }
}

for (const open of [null, '', '5', '55', '123', '111', '11x']) {
  assert.equal(matchesCloseDpPattern(open, forecast(0.55)), false)
}
for (const invalid of [null, undefined, forecast(NaN), forecast(2), { favored: 'DP', dpProbability: 0.4 }]) {
  assert.equal(matchesCloseDpPattern('550', invalid), false)
}
assert.equal(matchesCloseDpPattern('550', forecast(0.32949)), false)
assert.equal(matchesCloseDpPattern('550', forecast(0.3295)), true)
assert.equal(panelTypeDisplay(forecast(0.3295)).badge, 'SP favored')

function csv(name) {
  return readFileSync(join(__dirname, name), 'utf8').trim().split(/\r?\n/).slice(1).map(line => line.split(','))
}
const expected = new Map()
const refit = new Map()
const adjustedOdds = new Map()
const simulated = new Map()
for (const [date, market, hit, app, adjusted] of csv('dp33_calls.csv')) {
  const key = date + '|' + market
  if (Number(app) >= 33) expected.set(key, Number(hit))
  adjustedOdds.set(key, Number(adjusted) / 100)
  if (Number(adjusted) >= 33) refit.set(key, Number(hit))
}
for (const [date, market, , , , , , , match, hit] of csv('selective_results.csv')) {
  if (match === '1') expected.set(date + '|' + market, Number(hit))
}

const seen = new Set()
const years = { 2024: 0, 2025: 0, 2026: 0 }
const actual = new Map()
for (const path of process.argv.slice(2)) {
  for (const line of readFileSync(path, 'utf8').trim().split(/\r?\n/)) {
    const { date, market, open, close, production } = JSON.parse(line)
    const year = date.slice(0, 4)
    const key = date + '|' + market
    assert(!seen.has(key), key)
    seen.add(key)
    years[year]++
    if (year !== '2026') assert.equal(new Set(open).size, 2)
    // Recheck the refitted simulation only where archived rounded odds are available.
    if (adjustedOdds.has(key) && matchesCloseDpPattern(open, forecast(adjustedOdds.get(key)))) {
      simulated.set(key, Number(new Set(close).size === 2))
    }
    const result = forecast(production[2])
    const display = panelTypeDisplay(result)
    const matched = matchesCloseDpPattern(open, result)
    const percent = Number(display.odds.match(/DP ([\d.]+)%/)[1])
    assert.equal(matched, new Set(open).size === 2 && percent >= 33, key)
    if (matched) actual.set(key, Number(new Set(close).size === 2))
  }
}
assert.deepEqual(years, { 2024: 1031, 2025: 1142, 2026: 4229 })
assert.deepEqual(actual, expected)
console.log(seen.size, 'frontend decisions verified against displayed odds and saved call ledgers')
for (const year of Object.keys(years)) {
  for (const group of ['Milan Day', 'Other markets', 'All']) {
    const calls = [...actual].filter(([key]) => key.startsWith(year) &&
      (group === 'All' || key.endsWith('|Milan Day') === (group === 'Milan Day')))
    console.log(year, group, calls.reduce((n, [, hit]) => n + hit, 0), '/', calls.length)
  }
}
assert.deepEqual(simulated, refit)
console.log('Refitted historical comparison:', [...refit.values()].reduce((a,b) => a+b, 0), '/', refit.size)
