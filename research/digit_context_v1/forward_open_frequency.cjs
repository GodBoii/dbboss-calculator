const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { entryWindow, liveInput } = require('../../scripts/sutta-top5-live-input.cjs')
const { frequencyAbsenceRule: rule, score } = require('../../scripts/forward-digit-picks.cjs')
const { POOLED_ANALYSIS_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { readResultBoard } = require('../../src/lib/result-availability.ts')
const { ALL_PANELS } = require('../../src/lib/predictor/panel-utils.ts')

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const legal = new Set(ALL_PANELS)
const pairs = Array.from({ length: 10 }, (_, left) => Array.from({ length: 9 - left }, (_, i) => [left, left + 1 + i])).flat()
const excluded = new Map(ALL_PANELS.map(panel => [panel, pairs.flatMap((pair, i) =>
  pair.every(digit => !panel.includes(String(digit))) ? [i] : [])]))

function predict(market, date, charts) {
  const start = new Date(Date.parse(`${date}T00:00:00Z`) - rule.days * 86400000).toISOString().slice(0, 10)
  const counts = pairs.map(() => 0), own = pairs.map(() => 0)
  const pool = new Set([...POOLED_ANALYSIS_MARKETS, market])
  let total = 0
  for (const name of pool) {
    const seen = new Set()
    for (const [day, opened, closed] of charts[name]) {
      if (day < start || day >= date || !legal.has(opened) || !legal.has(closed)) continue
      assert(!seen.has(day), `Duplicate chart row ${name}/${day}`)
      seen.add(day)
      total++
      for (const index of excluded.get(opened)) {
        counts[index]++
        if (name === market) own[index]++
      }
    }
  }
  assert(total > 0)
  const scores = own.map((value, i) => value + rule.pooledWeight * counts[i] / total)
  return pairs[scores.indexOf(Math.max(...scores))]
}

async function register(date, path) {
  const input = await liveInput('pre', date, false, true, false, false, false, true)
  const forecasts = input.forecasts.filter(row => row.absenceComparison).map(row => ({
    date, market: row.market, channel: 'open', cutoff: row.cutoff, evidence: row.evidence,
    v2: row.absenceComparison.challenger, challenger: predict(row.market, date, input.charts),
  }))
  const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
  const now = new Date()
  const ready = forecasts.filter(row => entryWindow(row.market, date, 'pre', now, null, board))
  assert(ready.length, 'No eligible pre-Open markets')
  const entry = { rule, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    capturedAt: input.capturedAt, recordedAt: now.toISOString(), forecasts: ready, skipped: input.skipped,
    chartDigests: Object.fromEntries(Object.entries(input.charts).map(([market, rows]) => [market,
      digest(rows.filter(([day]) => day < date))])) }
  score([entry], {})
  writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
  console.log(`Froze ${ready.length} Open comparisons against released V2`)
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'parity') {
    assert.equal(args.length, 2)
    const { charts } = JSON.parse(gunzipSync(readFileSync(args[0])))
    const rows = JSON.parse(readFileSync(args[1], 'utf8'))
    assert.equal(rows.length, 130)
    for (const row of rows) assert.deepEqual(predict(row.market, row.date, charts), row.pair, `${row.market}/${row.date}`)
    console.log(`${rows.length} predictions matched Python`)
  } else {
    assert(command === 'register' && args.length === 2 && /^\d{4}-\d{2}-\d{2}$/.test(args[0]),
      'Use register DATE OUTPUT or parity CHARTS FIXTURES')
    await register(...args)
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { predict }
