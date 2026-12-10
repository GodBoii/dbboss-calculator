const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { test } = require('node:test')
const { buildScorecard, compareOpenAbsence } = require('./forward_scorecard.cjs')
const { comparison: present } = require('./forward_close_present_offset.cjs')
const absentFit = require('./close-forward-fit.json')

const absence = { id: absentFit.rule, fitSha256: createHash('sha256').update(JSON.stringify(absentFit)).digest('hex') }

const date = '2026-12-10'
const forecast = { date, market: 'Kalyan', open: '120', cutoff: `${date}T10:00:00Z`, baseline: [1, 2], challenger: [7, 8] }
const registry = (policy, forecasts = [forecast]) => ({ policy, forecasts,
  capturedAt: `${date}T08:00:00Z`, recordedAt: `${date}T08:01:00Z` })

test('the same Close draw scores once per rule with the correct hit definition', () => {
  const score = buildScorecard([registry(absence), registry(present.policy)], { Kalyan: [[date, '120', '123']] }, date)
  const absent = score[absence.id].rolling[7].scores['close_known/absent']
  const included = score[present.policy.id].rolling[7].scores['close_known/present']
  assert.equal(absent.matched, 1)
  assert.equal(absent.wins, 1)
  assert.equal(included.matched, 1)
  assert.equal(included.losses, 1)
})

test('a correction and an unpublished result never enter the hit-rate denominator', () => {
  const entries = [registry(present.policy, [forecast, { ...forecast, market: 'Sridevi' }])]
  const score = buildScorecard(entries, { Kalyan: [[date, '230', '123']] }, date)
  const result = score[present.policy.id].daily[date]['close_known/present']
  assert.equal(result.registered, 2)
  assert.equal(result.correctedOpen, 1)
  assert.equal(result.pending, 1)
  assert.equal(result.matched, 0)
  assert.equal(result.challengerRate, null)
})

test('repeated registrations and a mismatched fit digest are rejected', () => {
  const entry = registry(present.policy)
  assert.throws(() => buildScorecard([entry, entry], {}, date), /Duplicate forecast/)
  assert.throws(() => buildScorecard([registry({ ...present.policy, fitSha256: 'different' })], {}, date))
})

test('absence comparisons use three-way overlap and verify the common chart and control', () => {
  const release = require('../../backtest_reports/2026-12-08/digit-absence-forward-dec10.json')
  const benchmark = require('../../backtest_reports/2026-12-10/digit-open-frequency-forward.json')
  const matched = benchmark.forecasts[0]
  const name = matched.market
  const outcome = String(matched.v2[0]) + '00'
  const charts = { [name]: [[date, outcome, '']] }
  const report = compareOpenAbsence([release, benchmark], charts, date).daily[date]
  assert.equal(report.registeredOverlap, 14)
  assert.equal(report.excluded, 0)
  assert.equal(report.matched, 1)
  assert.equal(report.pending, 13)
  assert.equal(report.hits.released, 0)
  assert.equal(report.paired.frequencyVsReleased.changedPicks, 8)
  const changed = { ...benchmark, chartDigests: { ...benchmark.chartDigests, Kalyan: 'different' } }
  const excluded = compareOpenAbsence([release, changed], charts, date).daily[date]
  assert.equal(excluded.excluded, 14)
  assert.equal(excluded.matched, 0)
})
