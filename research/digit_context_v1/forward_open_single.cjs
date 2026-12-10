const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { entryWindow, liveInput } = require('../../scripts/sutta-top5-live-input.cjs')
const { buildCombinedAnalysis } = require('../../src/lib/combined-prediction.ts')
const { POOLED_ANALYSIS_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { predictAdaptiveOpenDigit } = require('../../src/lib/one-digit-open.ts')
const { predictPanelOpenDigit } = require('../../src/lib/one-digit-open-panel.ts')
const { readResultBoard } = require('../../src/lib/result-availability.ts')
const { calculateSutta, ALL_PANELS } = require('../../src/lib/predictor/panel-utils.ts')

const fit = require('../../src/lib/one-digit-open-panel-fit.json')
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const policy = { id: 'v2-panel-one-digit-open', fit: digest(fit) }
const legal = new Set(ALL_PANELS)
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function record(market, [iso, openPanel, closePanel]) {
  const monday = new Date(`${iso}T00:00:00Z`)
  assert.equal(monday.toISOString().slice(0, 10), iso)
  const weekday = monday.getUTCDay()
  monday.setUTCDate(monday.getUTCDate() - (weekday + 6) % 7)
  const openSutta = legal.has(openPanel) ? calculateSutta(openPanel) : -1
  const closeSutta = legal.has(closePanel) ? calculateSutta(closePanel) : -1
  return { market, id: `${market}|${iso}`, day: days[weekday], dateRangeEnd: iso,
    dateRangeStart: monday.toISOString().slice(0, 10).split('-').reverse().join('/'),
    openPanel, closePanel, openSutta, closeSutta, jodi: closeSutta < 0 ? '' : `${openSutta}${closeSutta}`, savedAt: 0 }
}

function score(registries, charts) {
  const seen = new Set()
  const counts = { pending: 0, scored: 0, oldHits: 0, liveHits: 0, changed: 0, wins: 0, losses: 0 }
  for (const entry of registries) {
    assert.deepEqual(entry.policy, policy)
    for (const row of entry.forecasts) {
      const key = `${row.market}|${row.date}`
      assert(!seen.has(key), `Duplicate forecast ${key}`)
      assert(Date.parse(entry.capturedAt) <= Date.parse(entry.recordedAt))
      assert(Date.parse(entry.recordedAt) < Date.parse(row.cutoff), `Missed cutoff for ${key}`)
      assert([row.old, row.live].every(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9))
      seen.add(key)
      const actual = charts[row.market]?.find(result => result[0] === row.date)?.[1]
      if (!legal.has(actual)) { counts.pending++; continue }
      const old = actual.includes(String(row.old)), live = actual.includes(String(row.live))
      counts.scored++
      counts.changed += Number(row.old !== row.live)
      counts.oldHits += Number(old)
      counts.liveHits += Number(live)
      counts.wins += Number(live && !old)
      counts.losses += Number(old && !live)
    }
  }
  return counts
}

async function register(date, path) {
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= fit.startsOn)
  const capture = await liveInput('pre', date)
  const histories = Object.fromEntries(Object.entries(capture.charts).map(([market, rows]) => [market,
    rows.filter(([iso]) => iso <= date).map(row => record(market, row))]))
  const forecasts = [], cache = new Map()
  for (const row of capture.forecasts) {
    const extra = POOLED_ANALYSIS_MARKETS.includes(row.market) ? '' : row.market
    const names = extra ? [...POOLED_ANALYSIS_MARKETS, extra] : POOLED_ANALYSIS_MARKETS
    const view = Object.fromEntries(names.map(market => [market, histories[market]]))
    function forecast(market, day) {
      const key = `${extra}|${market}|${day}`
      if (!cache.has(key)) {
        const prior = view[market].filter(value => value.dateRangeEnd < day)
        const prediction = buildCombinedAnalysis(market, prior, view, new Date(`${day}T12:00:00+05:30`), null, null,
          { panelPolicy: 'baseline', includeDigitProbabilities: true })
        cache.set(key, prediction.status === 'ready' ? prediction.open.appearanceProbabilities : null)
      }
      return cache.get(key)
    }
    const probabilities = forecast(row.market, date)
    if (!probabilities) continue
    const replacement = predictPanelOpenDigit(row.market, date, view, probabilities)
    const old = predictAdaptiveOpenDigit(row.market, date, probabilities, view, forecast)
    forecasts.push({ market: row.market, date, cutoff: row.cutoff, old, live: replacement ?? old,
      usedPanelModel: replacement !== null })
  }
  const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
  const now = new Date()
  const eligible = forecasts.filter(row => entryWindow(row.market, row.date, 'pre', now, null, board))
  assert(eligible.length, 'No verified pre-Open windows remain')
  const entry = { policy, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    capturedAt: capture.capturedAt, recordedAt: now.toISOString(), forecasts: eligible,
    chartHashes: Object.fromEntries(Object.entries(histories).map(([market, rows]) => [market, digest(rows)])) }
  score([entry], {})
  writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
  console.log(`Froze ${eligible.length} Open comparisons, with ${eligible.filter(row => row.old !== row.live).length} changed picks`)
}

async function main() {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'register') {
    assert.equal(args.length, 2)
    await register(...args)
    return
  }
  assert(mode === 'score' && args.length, 'Use register DATE FILE or score REGISTRY ...')
  const data = await liveInput('outcomes-partial')
  const entries = args.map(path => JSON.parse(readFileSync(path, 'utf8')))
  console.log(JSON.stringify({ capturedAt: data.capturedAt, unavailable: data.unavailable, results: score(entries, data.charts) }, null, 2))
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { record, score }
