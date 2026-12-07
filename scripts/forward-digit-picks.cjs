const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { liveInput } = require('./sutta-top5-live-input.cjs')

const rule = { id: 'pooled-present-pair-v1', days: 365 }
const channels = { open: 1, close_pre: 2 }
const choices = Array.from({ length: 10 }, (_, left) => Array.from({ length: 9 - left }, (_, i) => [left, left + i + 1])).flat()
const sha256 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso) && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso
const pairKey = pair => Array.isArray(pair) && pair.length === 2 ? [...pair].sort((a, b) => a - b).join('') : ''
const legalPairs = new Set(choices.map(pairKey))
const hit = (pair, panel) => pair.every(digit => panel.includes(String(digit)))

function pooledPair(charts, target, channel) {
  const start = new Date(Date.parse(`${target}T00:00:00Z`) - rule.days * 86400000).toISOString().slice(0, 10)
  const prior = Object.values(charts).flat().filter(([date, open, close]) => date >= start && date < target && open && close)
  assert(prior.length, 'Pooled history is empty')
  const counts = choices.map(pair => prior.reduce((total, row) => total + Number(hit(pair, row[channels[channel]])), 0))
  return choices[counts.indexOf(Math.max(...counts))]
}

function score(registries, charts) {
  const seen = new Set()
  const results = Object.fromEntries(Object.keys(channels).map(channel => [channel,
    { pending: 0, scored: 0, v2Hits: 0, challengerHits: 0, wins: 0, losses: 0, rows: [] }]))
  const outcomeByMarket = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market,
    new Map(rows.map(row => [row[0], row]))]))
  for (const entry of registries) {
    assert.deepEqual(entry.rule, rule)
    for (const row of entry.forecasts) {
      const key = `${row.date}|${row.market}|${row.channel}`
      assert(validDate(row.date) && Object.hasOwn(channels, row.channel) && !seen.has(key), key)
      assert(legalPairs.has(pairKey(row.v2)) && legalPairs.has(pairKey(row.challenger)), key)
      assert(Date.parse(entry.capturedAt) <= Date.parse(entry.recordedAt) &&
        Date.parse(entry.recordedAt) < Date.parse(row.cutoff), `Invalid capture time for ${key}`)
      seen.add(key)
      const actual = outcomeByMarket[row.market]?.get(row.date)?.[channels[row.channel]]
      const result = results[row.channel]
      if (!actual) {
        result.pending++
        continue
      }
      const v2 = hit(row.v2, actual)
      const challenger = hit(row.challenger, actual)
      result.scored++
      result.v2Hits += Number(v2)
      result.challengerHits += Number(challenger)
      result.wins += Number(challenger && !v2)
      result.losses += Number(v2 && !challenger)
      result.rows.push({ ...row, actual, hits: { v2, challenger } })
    }
  }
  return results
}

async function register(target, output) {
  const input = await liveInput('pre', target, false, true, false, false, true)
  const candidates = Object.fromEntries(Object.keys(channels).map(channel => [channel, pooledPair(input.charts, target, channel)]))
  const recordedAt = new Date().toISOString()
  const forecasts = input.forecasts.filter(row => recordedAt < row.cutoff).flatMap(row => Object.entries(row.presentDigits)
    .map(([channel, v2]) => ({ market: row.market, date: row.date, cutoff: row.cutoff, evidence: row.evidence,
      channel, v2, challenger: candidates[channel] })))
  assert(forecasts.length, `No eligible forecasts for ${target}: ${JSON.stringify(input.skipped)}`)
  const entry = { rule, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    capturedAt: input.capturedAt, recordedAt, forecasts, skipped: input.skipped,
    chartDigests: Object.fromEntries(Object.entries(input.charts).map(([market, rows]) => [market,
      sha256(rows.filter(([day]) => day < target))])) }
  score([entry], {})
  writeFileSync(output, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
  console.log(`Frozen ${forecasts.length} V2 and challenger comparisons`)
}

async function main() {
  const [operation, ...args] = process.argv.slice(2)
  if (operation === 'register') {
    assert(args.length === 2 && validDate(args[0]), 'Use register YYYY-MM-DD FILE')
    await register(...args)
  } else {
    assert(operation === 'score' && args.length, 'Use score REGISTRY [REGISTRY ...]')
    const entries = args.map(path => JSON.parse(readFileSync(path, 'utf8')))
    const input = await liveInput('outcomes-partial')
    console.log(JSON.stringify({ capturedAt: input.capturedAt, unavailable: input.unavailable,
      results: score(entries, input.charts) }, null, 2))
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { pooledPair, score }
