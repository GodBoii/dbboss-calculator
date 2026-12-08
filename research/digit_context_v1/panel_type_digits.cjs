const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
require('../dp_panel_v3/ts-loader.cjs')
const { buildPanelTypeForecaster, combinedDpMass } = require('../../src/lib/combined-panel-type.ts')
const { buildPooledPresentDigits } = require('../../src/lib/combined-present-digits.ts')
const { ALL_PANELS } = require('../../src/lib/predictor/panel-utils.ts')

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pairs = Array.from({ length: 10 }, (_, a) => Array.from({ length: 9 - a }, (_, i) => [a, a + 1 + i])).flat()
const choices = { absent: pairs, present: pairs, single: Array.from({ length: 10 }, (_, digit) => [digit]) }
const kind = ALL_PANELS.map(panel => new Set(panel).size)
const matches = (mode, pick, panel) => pick.every(digit => panel.includes(String(digit)) === (mode !== 'absent'))
const memberships = Object.fromEntries(Object.entries(choices).map(([mode, picks]) => [mode,
  picks.map(pick => ALL_PANELS.flatMap((panel, index) => matches(mode, pick, panel) ? [index] : []))]))
const existing = (pick, mode) => mode === 'single' ? [pick] : pick
const weights = [0.25, 0.5, 1]
const windows = {
  selection: ['2026-01-01', '2026-04-30'], validation: ['2026-05-01', '2026-08-31'], holdout: ['2026-09-01', '2026-11-26'],
  7: ['2026-12-01', '2026-12-07'], 30: ['2026-11-08', '2026-12-07'], 90: ['2026-09-09', '2026-12-07'], 180: ['2026-06-11', '2026-12-07'],
}

function readLedger(path) {
  const [header, ...rows] = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(JSON.parse)
  assert.deepEqual(header.panels, ALL_PANELS)
  return { header, rows: rows.filter(row => row.side === 'close') }
}

function chartRecords(charts) {
  return Object.fromEntries(Object.entries(charts).map(([market, draws]) => [market, draws.map(([date, openPanel, closePanel]) => {
    const monday = new Date(`${date}T00:00:00Z`)
    const weekday = monday.getUTCDay()
    monday.setUTCDate(monday.getUTCDate() - (weekday + 6) % 7)
    const dateRangeStart = monday.toISOString().slice(0, 10).split('-').reverse().join('/')
    return { dateRangeStart, dateRangeEnd: date, day: weekdays[weekday], openPanel, closePanel }
  })]))
}

function reweight(probabilities, dpShare) {
  const nonTriple = probabilities.reduce((total, value, i) => total + (kind[i] === 1 ? 0 : value), 0)
  const dp = combinedDpMass(probabilities)
  const ratios = [1, 1, dpShare / dp, (1 - dpShare) / (1 - dp)]
  const adjusted = probabilities.map((value, i) => value * ratios[kind[i]])
  assert(Math.abs(adjusted.reduce((total, value) => total + value, 0) - 1) < 1e-9)
  assert(nonTriple > 0)
  return adjusted
}

function best(members, distribution) {
  const scores = members.map(indices => indices.reduce((sum, i) => sum + distribution[i], 0))
  return scores.indexOf(Math.max(...scores))
}

function replay(before, after, histories, outcomes, known) {
  const counts = Object.fromEntries(Object.keys(choices).map(mode => [mode, Object.fromEntries(Object.keys(windows)
    .map(window => [window, { panels: 0, baselineHits: 0, hits: weights.map(() => 0) }]))]))
  const estimators = new Map()
  for (const row of after) {
    const matched = before.get(`${row.date}|${row.market}`)
    const actual = outcomes[row.market].get(row.date)
    assert(matched && actual && matched.panel === actual[2] && row.panel === actual[2])
    const declared = known ? actual[1] : null
    const key = `${row.date}|${declared ?? ''}`
    if (!estimators.has(key)) {
      const weekday = weekdays[new Date(`${row.date}T00:00:00Z`).getUTCDay()]
      estimators.set(key, buildPanelTypeForecaster(histories, row.date, weekday, declared))
    }
    const forecast = estimators.get(key)('close', combinedDpMass(row.distribution))
    const adjusted = reweight(row.distribution, forecast.dpProbability)
    const distributions = weights.map(weight => adjusted.map((p, i) => (1 - weight) * row.distribution[i] + weight * p))
    const livePresent = known ? row.baseline.present : buildPooledPresentDigits(row.market, histories, row.date)?.close ?? row.baseline.present
    for (const [mode, picks] of Object.entries(choices)) {
      const base = mode === 'present' ? livePresent : existing(mode === 'single' ? matched.baseline.single : row.baseline.absent, mode)
      const raw = best(memberships[mode], row.distribution)
      const updated = distributions.map(distribution => {
        const selected = best(memberships[mode], distribution)
        return selected === raw ? base : picks[selected]
      })
      for (const [period, [start, end]] of Object.entries(windows)) {
        if (row.date < start || row.date > end) continue
        const score = counts[mode][period]
        score.panels++
        score.baselineHits += Number(matches(mode, base, row.panel))
        updated.forEach((pick, i) => { score.hits[i] += Number(matches(mode, pick, row.panel)) })
      }
    }
  }
  return Object.fromEntries(Object.entries(counts).map(([mode, totals]) => {
    const selected = totals.selection.hits.indexOf(Math.max(...totals.selection.hits))
    return [mode, { weight: weights[selected], windows: Object.fromEntries(Object.entries(totals).map(([window, values]) => [window,
      { panels: values.panels, baselineHits: values.baselineHits, challengerHits: values.hits[selected] }])) }]
  }))
}

const [beforePath, ...afterPaths] = process.argv.slice(2)
assert(beforePath && afterPaths.length, 'Use BEFORE_LEDGER AFTER_LEDGER [...]')
const { header, rows } = readLedger(beforePath)
const known = afterPaths.flatMap(path => {
  const item = readLedger(path)
  assert(item.header.closeAfterOpen && item.header.sha256 === header.sha256)
  return item.rows
})
const bytes = readFileSync(header.source)
assert.equal(createHash('sha256').update(bytes).digest('hex'), header.sha256)
const { charts } = JSON.parse(gunzipSync(bytes))
const histories = chartRecords(charts)
const outcomes = Object.fromEntries(Object.entries(charts).map(([market, draws]) => [market, new Map(draws.map(row => [row[0], row]))]))
const before = new Map(rows.map(row => [`${row.date}|${row.market}`, row]))
assert.equal(before.size, rows.length)
assert.equal(new Set(known.map(row => `${row.date}|${row.market}`)).size, before.size)
console.log(JSON.stringify({ source: header.sha256, beforeOpen: replay(before, rows, histories, outcomes, false),
  afterOpen: replay(before, known, histories, outcomes, true) }, null, 2))
