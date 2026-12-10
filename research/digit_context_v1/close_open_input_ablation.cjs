const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { record } = require('./forward_open_single.cjs')
const { POOLED_ANALYSIS_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { buildCombinedAnalysis } = require('../../src/lib/combined-prediction.ts')
const { calculateSutta } = require('../../src/lib/predictor/panel-utils.ts')

const start = '2026-06-11'
const end = '2026-12-07'
const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / 86400000
const modes = ['absent', 'present']
const phases = ['beforeOpen', 'previousWeekOpen', 'confirmedOpenSutta', 'confirmedOpen']

function readLedger(path) {
  const [header, ...rows] = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(JSON.parse)
  return { header, rows: rows.filter(row => row.side === 'close') }
}

function sampledDay(date) {
  const day = dayNumber(date)
  const weekday = (day + 3) % 7
  const week = (day + 3 - weekday) / 7
  return weekday === week % 7
}

function run(before, after, charts) {
  const original = new Map(before.map(row => [`${row.date}|${row.market}`, row]))
  assert.equal(original.size, before.length)
  assert.equal(new Set(after.map(row => `${row.date}|${row.market}`)).size, original.size)
  const records = Object.fromEntries(Object.entries(charts).map(([market, draws]) => [market, draws
    .filter(([, open, close]) => open && close).map(draw => record(market, draw))]))
  const dates = Object.fromEntries(Object.entries(charts).map(([market, draws]) => [market, new Map(draws.map(row => [row[0], row]))]))
  const outcomes = []
  let missingPrevious = 0
  for (const row of after) {
    const { date, market } = row
    if (date < start || date > end || !sampledDay(date)) continue
    const priorForecast = original.get(`${date}|${market}`)
    const [, open, close] = dates[market].get(date)
    assert(priorForecast?.panel === close && row.panel === close && row.knownOpenPanel === open)
    const previousDay = new Date((dayNumber(date) - 7) * 86400000).toISOString().slice(0, 10)
    const previousOpen = dates[market].get(previousDay)?.[1]
    if (!previousOpen) { missingPrevious++; continue }
    const pool = new Set([...POOLED_ANALYSIS_MARKETS, market])
    const source = Object.fromEntries([...pool].map(name => [name, records[name].filter(value => value.dateRangeEnd < date)]))
    const when = new Date(`${date}T12:00:00+05:30`)
    const predict = (sutta, panel) => {
      const result = buildCombinedAnalysis(market, source[market], source, when, sutta, panel)
      assert(result.status === 'ready' && result.targetDate === date)
      return { absent: result.close.absentDigits, present: result.close.presentDigits }
    }
    // The pre-Open ledger was built before V2 shipped its pooled present pair.
    const presentControl = predict(null, null).present
    const pairs = { beforeOpen: { absent: priorForecast.baseline.absent, present: presentControl },
      previousWeekOpen: predict(null, previousOpen), confirmedOpenSutta: predict(calculateSutta(open), null),
      confirmedOpen: row.baseline }
    const hits = Object.fromEntries(phases.map(phase => [phase, Object.fromEntries(modes.map(mode => [mode,
      pairs[phase][mode].every(digit => close.includes(String(digit)) === (mode === 'present'))]))]))
    outcomes.push({ date, market, open, previousOpen, close, hits })
  }
  assert(outcomes.length > 0)
  const tally = rows => Object.fromEntries(phases.map(phase => [phase, Object.fromEntries(modes.map(mode => {
    const hits = rows.filter(row => row.hits[phase][mode]).length
    const wins = rows.filter(row => row.hits[phase][mode] && !row.hits.confirmedOpen[mode]).length
    const losses = rows.filter(row => !row.hits[phase][mode] && row.hits.confirmedOpen[mode]).length
    return [mode, { hits, winsVsFull: wins, lossesVsFull: losses }]
  }))]))
  return { start, end, panels: outcomes.length, missingPrevious, differentOpenPanels: outcomes.filter(row => row.open !== row.previousOpen).length,
    scores: tally(outcomes), months: Object.fromEntries([...new Set(outcomes.map(row => row.date.slice(0, 7)))].sort()
      .map(month => {
        const subset = outcomes.filter(row => row.date.startsWith(month))
        return [month, { panels: subset.length, scores: tally(subset) }]
      })) }
}

const [beforePath, ...afterPaths] = process.argv.slice(2)
assert(beforePath && afterPaths.length, 'Use BEFORE.jsonl AFTER.jsonl [...]')
const before = readLedger(beforePath)
const after = afterPaths.flatMap(path => {
  const ledger = readLedger(path)
  assert(ledger.header.closeAfterOpen && ledger.header.sha256 === before.header.sha256)
  assert.deepEqual(ledger.header.panels, before.header.panels)
  return ledger.rows
})
const bytes = readFileSync(before.header.source)
assert.equal(createHash('sha256').update(bytes).digest('hex'), before.header.sha256)
const { charts } = JSON.parse(gunzipSync(bytes))
console.log(JSON.stringify({ chartSha256: before.header.sha256, ...run(before.rows, after, charts) }, null, 2))
