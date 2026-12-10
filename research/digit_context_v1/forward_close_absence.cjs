const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { entryWindow, liveInput } = require('../../scripts/sutta-top5-live-input.cjs')
const { readResultBoard } = require('../../src/lib/result-availability.ts')
const { ALL_PANELS, calculateSutta } = require('../../src/lib/predictor/panel-utils.ts')
const fit = require('./close-forward-fit.json')

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const policy = { id: fit.rule, fitSha256: digest(fit) }
assert.equal(digest(ALL_PANELS), fit.panelOrderSha256)
const digits = Array.from({ length: 10 }, (_, digit) => digit)
const pairs = digits.flatMap(a => digits.filter(b => b > a).map(b => [a, b]))
const presence = new Map(ALL_PANELS.map(panel => [panel, digits.map(digit => Number(panel.includes(String(digit))))]))
const hit = (panel, pair) => pair.every(digit => !panel.includes(String(digit)))
const eligible = pairs.map(pair => ALL_PANELS.flatMap((panel, index) => hit(panel, pair) ? [index] : []))

function predict({ market, date, open, baseline, distribution }, chart) {
  assert(fit.markets.includes(market) && presence.has(open))
  assert(distribution.length === ALL_PANELS.length && distribution.every(p => Number.isFinite(p) && p >= 0))
  assert(Math.abs(distribution.reduce((sum, p) => sum + p, 0) - 1) < 1e-9)
  const mass = probabilities => eligible.map(indices => indices.reduce((sum, index) => sum + probabilities[index], 0))
  const raw = mass(distribution)
  const [first, second] = [...raw].sort((a, b) => b - a)
  if (first - second > fit.margin) return baseline
  const local = chart.filter(([iso, opened, closed]) => iso < date && presence.has(opened) && presence.has(closed))
    .sort(([a], [b]) => a.localeCompare(b)).slice(-180)
  assert.equal(local.length, 180)
  const [, lastOpen, lastClose] = local.at(-1)
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const own = digits.map(digit => local.reduce((sum, row) => sum + presence.get(row[2])[digit], 0) / local.length)
  const features = [1, 1, ...fit.markets.map(name => Number(market === name)),
    ...Array.from({ length: 7 }, (_, index) => Number(index === weekday)),
    ...presence.get(lastOpen), ...presence.get(lastClose), ...own,
    ...digits.map(digit => open.split(String(digit)).length - 1),
    ...digits.map(digit => Number(calculateSutta(open) === digit)),
    ...[1, 2, 3].map(kind => Number(new Set(open).size === kind))]
  assert.equal(features.length, fit.panelCoefficients.length)
  const logits = ALL_PANELS.map((_, index) => features.reduce((sum, value, i) => sum + value * fit.panelCoefficients[i][index], 0))
  const max = Math.max(...logits)
  const weight = logits.map(logit => Math.exp(logit - max))
  const total = weight.reduce((sum, p) => sum + p, 0)
  const transferred = mass(weight.map(p => p / total))
  const adjusted = raw.map((p, index) => (p + transferred[index]) * 0.5)
  const best = adjusted.indexOf(Math.max(...adjusted))
  return best === raw.indexOf(first) ? baseline : pairs[best]
}

function score(entries, charts, comparison = { policy, hit }) {
  const seen = new Set()
  const results = { pending: 0, correctedOpen: 0, matched: 0, baselineHits: 0, challengerHits: 0, wins: 0, losses: 0 }
  for (const entry of entries) {
    assert.deepEqual(entry.policy, comparison.policy)
    for (const row of entry.forecasts) {
      const key = `${row.date}|${row.market}`
      assert(!seen.has(key), `Duplicate forecast: ${key}`)
      assert(Date.parse(entry.capturedAt) <= Date.parse(entry.recordedAt) &&
        Date.parse(entry.recordedAt) < Date.parse(row.cutoff), `Late forecast: ${key}`)
      for (const pair of [row.baseline, row.challenger]) assert(pairs.some(candidate => String(candidate) === String(pair)))
      seen.add(key)
      const actual = charts[row.market]?.find(([iso]) => iso === row.date)
      if (!presence.has(actual?.[2])) { results.pending++; continue }
      if (actual[1] !== row.open) { results.correctedOpen++; continue }
      const old = comparison.hit(actual[2], row.baseline), next = comparison.hit(actual[2], row.challenger)
      results.matched++
      results.baselineHits += Number(old)
      results.challengerHits += Number(next)
      results.wins += Number(next && !old)
      results.losses += Number(old && !next)
    }
  }
  return results
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'parity') {
    assert.equal(args.length, 2)
    const bytes = readFileSync(args[0])
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fit.chartSha256)
    const { charts } = JSON.parse(gunzipSync(bytes))
    const rows = JSON.parse(readFileSync(args[1], 'utf8'))
    assert.equal(rows.length, 130)
    for (const row of rows) assert.deepEqual(predict(row, charts[row.market]), row.challenger, `${row.market}/${row.date}`)
    console.log(`${rows.length} Close forecasts matched the archived Python model`)
    return
  }
  if (command === 'score') {
    assert(args.length)
    const input = await liveInput('outcomes-partial')
    const entries = args.map(path => JSON.parse(readFileSync(path, 'utf8')))
    console.log(JSON.stringify({ capturedAt: input.capturedAt, ...score(entries, input.charts) }, null, 2))
    return
  }
  assert(command === 'register' && args.length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(args[0]),
    'Use register DATE FILE [PRIOR_REGISTRY ...], score FILE [...], or parity CHARTS.gz FIXTURES.json')
  const [date, path, ...previous] = args
  const entry = await register(date, previous.map(file => JSON.parse(readFileSync(file, 'utf8'))))
  if (!entry) { console.log(`No verified, unregistered Close windows for ${date}`); return }
  writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
  console.log(`Froze ${entry.forecasts.length} confirmed-Open Close comparisons`)
}

async function register(date, entries, comparison = null) {
  return (await registerTogether(date, [{ entries, comparison }]))[0]
}

async function registerTogether(date, cohorts) {
  for (const { entries, comparison } of cohorts) score(entries, {}, comparison ?? undefined)
  const input = await liveInput('known', date, false, false, false, true, cohorts.some(group => group.comparison), false, true)
  const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
  const now = new Date()
  const ready = input.forecasts.filter(row => entryWindow(row.market, date, 'known', now, { openPanel: row.openPanel }, board))
  if (!ready.length) return cohorts.map(() => null)
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const chartDigests = Object.fromEntries(Object.entries(input.charts).map(([market, rows]) => [market,
    digest(rows.filter(([iso]) => iso < date))]))
  return cohorts.map(({ entries, comparison }) => {
    const previous = new Set(entries.flatMap(entry => entry.forecasts.filter(row => row.date === date).map(row => row.market)))
    const forecasts = ready.filter(row => !previous.has(row.market)).map(row => {
      const { market, openPanel: open, cutoff, evidence, closeAbsence } = row
      const baseline = comparison ? row.presentDigits.close_known : closeAbsence.baseline
      const proposal = { market, date, open, distribution: closeAbsence.distribution, baseline }
      const challenger = comparison ? comparison.predict(proposal) : predict(proposal, input.charts[market])
      return { market, date, open, cutoff, evidence, baseline, challenger }
    }).filter(row => Date.now() < Date.parse(row.cutoff))
    if (!forecasts.length) return null
    const entry = { policy: comparison?.policy ?? policy, revision, capturedAt: input.capturedAt,
      recordedAt: new Date().toISOString(), forecasts, chartDigests }
    score([entry], {}, comparison ?? undefined)
    return entry
  })
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { predict, register, registerTogether, score }
