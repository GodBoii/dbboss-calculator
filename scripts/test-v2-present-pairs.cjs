const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const { gunzipSync } = require('node:zlib')
const { pooledPair } = require('./forward-digit-picks.cjs')
const { POOLED_ANALYSIS_MARKETS } = require('../src/lib/analysis-markets.ts')
const { buildPooledPresentDigits } = require('../src/lib/combined-present-digits.ts')
const { calibrateOpenAbsence } = require('../src/lib/combined-open-absence.ts')
const { buildCombinedAnalysis } = require('../src/lib/combined-prediction.ts')
const { ALL_PANELS, calculateSutta } = require('../src/lib/predictor/panel-utils.ts')

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
function record(market, [iso, openPanel, closePanel]) {
  const monday = new Date(`${iso}T00:00:00Z`)
  const weekday = monday.getUTCDay()
  monday.setUTCDate(monday.getUTCDate() - (weekday + 6) % 7)
  const dateRangeStart = monday.toISOString().slice(0, 10).split('-').reverse().join('/')
  const openSutta = calculateSutta(openPanel)
  const closeSutta = calculateSutta(closePanel)
  return { id: `${market}|${iso}`, market, dateRangeStart, dateRangeEnd: iso, day: weekdays[weekday],
    openPanel, closePanel, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}`, savedAt: 0 }
}

test('pooled picks use complete prior draws, include the first day of the window and break ties numerically', () => {
  const histories = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(market => [market, [
    ['2025-12-08', '120', '340'], ['2025-12-07', '780', '890'], ['2026-12-08', '780', '890'],
    ['2026-12-07', '789', ''],
  ].map(row => record(market, row))]))
  assert.deepEqual(buildPooledPresentDigits('Kalyan', histories, '2026-12-08'), { open: [0, 1], close: [0, 3] })
  histories['Supreme Day'] = [record('Supreme Day', ['2026-12-07', '123', '456'])]
  assert.deepEqual(buildPooledPresentDigits('Supreme Day', histories, '2026-12-08'), { open: [1, 2], close: [0, 3] })
  assert.equal(buildPooledPresentDigits('Kalyan', { ...histories, 'Main Bazar': [] }, '2026-12-08'), null)
})

const charts = JSON.parse(gunzipSync(readFileSync('backtest_reports/2026-12-08/digit-charts-through-dec07.json.gz'))).charts
const histories = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market, rows.map(row => record(market, row))]))

test('Open absence corrections match all 130 frozen Python picks', () => {
  const fixtures = require('./fixtures/open-absence-residuals.json')
  const pairs = Array.from({ length: 10 }, (_, a) => Array.from({ length: 9 - a }, (_, i) => [a, a + i + 1])).flat()
  assert.equal(fixtures.length, 130)
  let changes = 0
  for (const fixture of fixtures) {
    const scores = pairs.map((digits, index) => ({ digits, probability: fixture.scores[index] }))
    const updated = calibrateOpenAbsence(fixture.market, scores, fixture.baseline)
    assert.deepEqual(updated, fixture.expected, `${fixture.market}/${fixture.date}`)
    changes += Number(updated.join('') !== fixture.baseline.join(''))
  }
  assert(changes > 0)
})

test('live V2 applies the Open absence correction without changing either Close phase', () => {
  const date = new Date('2026-12-08T12:00:00+05:30')
  const market = 'Kalyan'
  const old = buildCombinedAnalysis(market, histories[market], histories, date, null, null, { openAbsencePolicy: 'baseline' })
  const live = buildCombinedAnalysis(market, histories[market], histories, date, null, null, { includePanelProbabilities: true })
  const adjusted = buildCombinedAnalysis(market, histories[market], histories, date, null, '550')
  const adjustedOld = buildCombinedAnalysis(market, histories[market], histories, date, null, '550', { openAbsencePolicy: 'baseline' })
  for (const result of [old, live, adjusted, adjustedOld]) assert.equal(result.status, 'ready')
  const slots = Array.from({ length: 10 }, (_, a) => Array.from({ length: 9 - a }, (_, i) => [a, a + i + 1])).flat()
  const scores = slots.map(digits => ({ digits, probability: ALL_PANELS.reduce((sum, panel, i) =>
    sum + (digits.every(digit => !panel.includes(String(digit))) ? live.open.panelProbabilities[i] : 0), 0) }))
  assert.deepEqual(live.open.absentDigits, calibrateOpenAbsence(market, scores, old.open.absentDigits))
  assert.deepEqual(live.close.absentDigits, old.close.absentDigits)
  assert.deepEqual(adjusted.close.absentDigits, adjustedOld.close.absentDigits)
  assert.deepEqual(adjusted.open.absentDigits, live.open.absentDigits)
})

test('before joint selection the audited pooled and adjusted pairs remain reproducible', () => {
  for (const market of ['Kalyan', 'Supreme Day', 'Supreme Night']) {
    const target = '2026-12-07'
    const prior = histories[market].filter(row => row.dateRangeEnd < target)
    const date = new Date(`${target}T12:00:00+05:30`)
    const known = histories[market].find(row => row.dateRangeEnd === target).openPanel
    const activePool = Object.fromEntries([...new Set([...POOLED_ANALYSIS_MARKETS, market])].map(name => [name, charts[name]]))
    const options = { includePanelProbabilities: true, closePresentPolicy: 'baseline', pairPolicy: 'baseline' }
    const pre = buildCombinedAnalysis(market, prior, histories, date, null, null, options)
    const post = buildCombinedAnalysis(market, prior, histories, date, null, known, options)
    assert.equal(pre.status, 'ready')
    assert.equal(post.status, 'ready')
    assert.deepEqual(pre.open.presentDigits, pooledPair(activePool, target, 'open'))
    assert.deepEqual(pre.close.presentDigits, pooledPair(activePool, target, 'close_pre'))
    assert.deepEqual(post.open, pre.open)
    const pairs = Array.from({ length: 10 }, (_, a) => Array.from({ length: 9 - a }, (_, b) => [a, a + b + 1])).flat()
    const scores = pairs.map(pair => ALL_PANELS.reduce((sum, panel, index) =>
      sum + (pair.every(digit => panel.includes(String(digit))) ? post.close.panelProbabilities[index] : 0), 0))
    assert.deepEqual(post.close.presentDigits, pairs[scores.indexOf(Math.max(...scores))])
  }
})

test('V2 resolves only conflicting pairs and preserves the rest of the forecast', () => {
  const market = 'Kalyan'
  const date = new Date('2026-12-04T12:00:00+05:30')
  const prior = histories[market].filter(row => row.dateRangeEnd < '2026-12-04')
  const options = { suttaCount: 5, includePanelTypeForecast: true, includeDigitProbabilities: true }
  const baseline = buildCombinedAnalysis(market, prior, histories, date, null, null, { ...options, pairPolicy: 'baseline' })
  const live = buildCombinedAnalysis(market, prior, histories, date, null, null, options)
  assert.equal(baseline.status, 'ready')
  assert.equal(live.status, 'ready')
  for (const side of [baseline.open, baseline.close]) {
    assert(side.presentDigits.some(d => side.absentDigits.includes(d)))
  }
  // Frozen joint optima from the independent 120-day Python replay.
  assert.deepEqual(live, {
    ...baseline,
    open: { ...baseline.open, presentDigits: [5, 9], absentDigits: [4, 6] },
    close: { ...baseline.close, presentDigits: [0, 2], absentDigits: [3, 4] },
  })
  const known = buildCombinedAnalysis(market, prior, histories, date, null, '599', options)
  const oldKnown = buildCombinedAnalysis(market, prior, histories, date, null, '599', { ...options, pairPolicy: 'baseline' })
  assert.equal(known.status, 'ready')
  assert.equal(oldKnown.status, 'ready')
  assert.deepEqual(known.close, oldKnown.close)
  assert.deepEqual(known.open, live.open)
})

test('V2 Close present offsets match Python before joint selection', () => {
  for (const [market, iso, open, control, expected] of [
    ['Kalyan Night', '2026-12-04', null, [1, 6], [0, 7]],
    ['Kalyan', '2026-11-03', '678', [4, 8], [5, 9]],
  ]) {
    const date = new Date(`${iso}T12:00:00+05:30`)
    const prior = histories[market].filter(row => row.dateRangeEnd < iso)
    const options = { includeDigitProbabilities: true, includePanelProbabilities: true, suttaCount: 5, pairPolicy: 'baseline' }
    const baseline = buildCombinedAnalysis(market, prior, histories, date, null, open, { ...options, closePresentPolicy: 'baseline' })
    const updated = buildCombinedAnalysis(market, prior, histories, date, null, open, options)
    assert.equal(baseline.status, 'ready')
    assert.equal(updated.status, 'ready')
    assert.deepEqual(baseline.close.presentDigits, control)
    assert.deepEqual(updated.close.presentDigits, expected)
    assert.deepEqual(updated, { ...baseline, close: { ...baseline.close, presentDigits: expected } })
    if (open) {
      const sutta = calculateSutta(open)
      assert.deepEqual(buildCombinedAnalysis(market, prior, histories, date, sutta, null, options),
        buildCombinedAnalysis(market, prior, histories, date, sutta, null, { ...options, closePresentPolicy: 'baseline' }))
    }
  }
})

if (process.env.DIGIT_V2_LEDGER) test('shipping pair matches the audited rolling counts on every scored panel', () => {
  const [header, ...lines] = readFileSync(process.env.DIGIT_V2_LEDGER, 'utf8').trim().split(/\r?\n/)
  assert.equal(JSON.parse(header).end, '2026-12-07')
  const targets = [
    ['2026-12-01', 172, [3, 3], [4, 5]], ['2026-11-08', 608, [15, 15], [20, 19]],
    ['2026-09-09', 2050, [43, 50], [53, 66]], ['2026-06-11', 4230, [117, 114], [120, 127]],
  ].map(([start, total, baseline, candidate]) => ({ start, total, baseline, candidate, seen: 0, before: [0, 0], after: [0, 0] }))
  const cache = new Map()
  for (const line of lines) {
    const row = JSON.parse(line)
    if (row.date < targets.at(-1).start) continue
    const key = `${row.market}|${row.date}`
    if (!cache.has(key)) cache.set(key, buildPooledPresentDigits(row.market, histories, row.date))
    const pick = cache.get(key)?.[row.side]
    assert(pick, key)
    const includes = digit => row.panel.includes(String(digit))
    const side = row.side === 'open' ? 0 : 1
    for (const item of targets) {
      if (row.date < item.start) continue
      item.seen++
      item.before[side] += Number(row.baseline.present.every(includes))
      item.after[side] += Number(pick.every(includes))
    }
  }
  for (const item of targets) {
    assert.equal(item.seen, item.total)
    assert.deepEqual(item.before, item.baseline)
    assert.deepEqual(item.after, item.candidate)
  }
})
