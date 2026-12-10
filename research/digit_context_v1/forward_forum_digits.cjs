const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { liveInput, entryWindow } = require('../../scripts/sutta-top5-live-input.cjs')
const { record } = require('./forward_open_single.cjs')
const { buildCombinedAnalysis } = require('../../src/lib/combined-prediction.ts')
const { POOLED_ANALYSIS_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { readResultBoard } = require('../../src/lib/result-availability.ts')
const { bestAppearanceDigit, predictAdaptiveOpenDigit } = require('../../src/lib/one-digit-open.ts')
const { predictPanelOpenDigit } = require('../../src/lib/one-digit-open-panel.ts')
const { ALL_PANELS } = require('../../src/lib/predictor/panel-utils.ts')

const policy = 'public-panel-vote-plurality-v1'
const blendPolicy = 'public-panel-v2-blend-15pct-v1'
const panelWeight = 0.15
const digits = Array.from({ length: 10 }, (_, digit) => [digit])
const pairs = digits.flatMap(([a]) => digits.filter(([b]) => b > a).map(([b]) => [a, b]))
const modes = { single: digits, present: pairs, absent: pairs }
const voteFields = { single: 'digitVotes', present: 'bothPresentVotes', absent: 'bothAbsentVotes' }
const sideIndex = { open: 1, close: 2 }
const legal = new Set(ALL_PANELS)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function plurality(votes, picks, baseline, postCount) {
  assert(votes && Object.entries(votes).every(([key, n]) => Number.isInteger(n) && n > 0 && n <= postCount &&
    picks.some(pick => pick.join('') === key)))
  const values = picks.map(pick => votes[pick.join('')] ?? 0)
  const best = Math.max(...values)
  const leaders = picks.filter((_, index) => values[index] === best)
  return best > 0 && leaders.length === 1 ? leaders[0] : baseline
}

function blend(sample, probabilities, baseline) {
  const weights = sample.postWeightedPanels
  assert(weights && Object.entries(weights).every(([panel, count]) => legal.has(panel) && Number.isFinite(count) && count > 0))
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0)
  assert(Number.isInteger(sample.posts) && sample.posts > 0 && Math.abs(total - sample.posts) < 1e-9)
  assert(probabilities?.length === ALL_PANELS.length && probabilities.every(value => Number.isFinite(value) && value >= 0) &&
    Math.abs(probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-9)
  const pooled = ALL_PANELS.map((panel, index) => (1 - panelWeight) * probabilities[index] + panelWeight * (weights[panel] ?? 0) / total)
  return Object.fromEntries(Object.entries(modes).map(([mode, choices]) => {
    const masses = distribution => choices.map(pick => ALL_PANELS.reduce((sum, panel, index) =>
      sum + (pick.every(digit => panel.includes(String(digit)) === (mode !== 'absent')) ? distribution[index] : 0), 0))
    const raw = masses(probabilities), combined = masses(pooled)
    const best = Math.max(...combined)
    const contenders = choices.filter((_, index) => best - combined[index] <= 1e-12)
    const selected = contenders[0]
    const rawLeader = choices[raw.indexOf(Math.max(...raw))]
    return [mode, contenders.length === 1 && selected !== rawLeader ? selected : baseline[mode]]
  }))
}

function score(entries, charts) {
  const seen = new Set()
  const total = () => ({ matched: 0, pending: 0, changed: 0, baselineHits: 0, challengerHits: 0, wins: 0, losses: 0 })
  const results = Object.fromEntries(Object.keys(sideIndex).map(side => [side,
    Object.fromEntries(Object.keys(modes).map(mode => [mode, total()]))]))
  for (const entry of entries) {
    assert([policy, blendPolicy].includes(entry.policy))
    assert.equal(entry.policy, entries[0].policy, 'Score each frozen rule separately')
    for (const row of entry.forecasts) {
      const key = `${row.date}|${row.market}|${row.side}`
      assert(!seen.has(key) && Object.hasOwn(sideIndex, row.side), key)
      assert(Date.parse(entry.snapshotFinishedAt) <= Date.parse(entry.recordedAt) &&
        Date.parse(entry.recordedAt) < Date.parse(row.cutoff), `Late forecast ${key}`)
      assert(Number.isInteger(row.posts) && row.posts > 0, key)
      seen.add(key)
      const actual = charts[row.market]?.find(([day]) => day === row.date)?.[sideIndex[row.side]]
      for (const [mode, choices] of Object.entries(modes)) {
        const result = results[row.side][mode]
        const { baseline, challenger } = row.picks[mode]
        for (const pick of [baseline, challenger]) assert(choices.some(legalPick => String(legalPick) === String(pick)), key)
        if (!legal.has(actual)) { result.pending++; continue }
        const hit = pick => pick.every(digit => actual.includes(String(digit)) === (mode !== 'absent'))
        const old = hit(baseline), next = hit(challenger)
        result.matched++
        result.changed += Number(String(baseline) !== String(challenger))
        result.baselineHits += Number(old)
        result.challengerHits += Number(next)
        result.wins += Number(next && !old)
        result.losses += Number(old && !next)
      }
    }
  }
  return results
}

async function register(snapshotPath, output, useBlend) {
  const bytes = readFileSync(snapshotPath)
  const snapshot = JSON.parse(bytes)
  const date = snapshot.targetDateIST
  const capture = await liveInput('pre', date)
  const histories = Object.fromEntries(Object.entries(capture.charts).map(([market, draws]) => [market,
    draws.filter(([day]) => day <= date).map(draw => record(market, draw))]))
  const forecasts = [], cache = new Map()
  for (const row of capture.forecasts) {
    const samples = snapshot.rows.filter(item => item.market === row.market && item.posts > 0)
    if (!samples.length) continue
    const extra = POOLED_ANALYSIS_MARKETS.includes(row.market) ? '' : row.market
    const pool = extra ? [...POOLED_ANALYSIS_MARKETS, extra] : POOLED_ANALYSIS_MARKETS
    const view = Object.fromEntries(pool.map(name => [name, histories[name]]))
    function forecast(market, day) {
      const key = `${extra}|${market}|${day}`
      if (!cache.has(key)) {
        const own = view[market].filter(value => value.dateRangeEnd < day)
        const value = buildCombinedAnalysis(market, own, view, new Date(`${day}T12:00:00+05:30`), null, null,
          { panelPolicy: 'baseline', includeDigitProbabilities: true, includePanelProbabilities: useBlend && day === date })
        cache.set(key, value.status === 'ready' ? value : null)
      }
      return cache.get(key)
    }
    const v2 = forecast(row.market, date)
    if (!v2 || v2.targetDate !== date) continue
    for (const sample of samples) {
      assert(Object.hasOwn(sideIndex, sample.side) && Date.parse(snapshot.finishedAt) < Date.parse(sample.cutoff))
      const result = v2[sample.side]
      const marginal = result.appearanceProbabilities
      const single = sample.side === 'close' ? bestAppearanceDigit(marginal)
        : predictPanelOpenDigit(row.market, date, view, marginal)
          ?? predictAdaptiveOpenDigit(row.market, date, marginal, view, (market, day) => forecast(market, day)?.open.appearanceProbabilities ?? null)
      const baseline = { single: [single], present: result.presentDigits, absent: result.absentDigits }
      const blended = useBlend ? blend(sample, result.panelProbabilities, baseline) : null
      const picks = Object.fromEntries(Object.entries(modes).map(([mode, choices]) => [mode, { baseline: baseline[mode],
        challenger: blended?.[mode] ?? plurality(sample[voteFields[mode]], choices, baseline[mode], sample.posts) }]))
      forecasts.push({ date, market: row.market, side: sample.side, cutoff: row.cutoff, posts: sample.posts, picks })
    }
  }
  const board = await readResultBoard(new Date(), AbortSignal.timeout(5000))
  const now = new Date()
  const ready = forecasts.filter(row => entryWindow(row.market, date, 'pre', now, null, board))
  assert(ready.length, 'No eligible forecasts with usable public guesses')
  const entry = { policy: useBlend ? blendPolicy : policy, snapshotSha256: sha256(bytes), snapshotFinishedAt: snapshot.finishedAt, chartCapturedAt: capture.capturedAt,
    recordedAt: now.toISOString(), forecasts: ready, chartHashes: Object.fromEntries(Object.entries(capture.charts)
      .map(([market, draws]) => [market, sha256(JSON.stringify(draws.filter(([day]) => day <= date)))])) }
  score([entry], {})
  writeFileSync(output, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx' })
  console.log(`Froze ${ready.length} market-sides with three paired predictions apiece`)
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'register' || command === 'register-blend') {
    assert.equal(args.length, 2)
    await register(args[0], args[1], command === 'register-blend')
    return
  }
  assert(command === 'score' && args.length, 'Use register or register-blend SNAPSHOT OUTPUT, or score REGISTRY [REGISTRY...]')
  const data = await liveInput('outcomes-partial')
  const entries = args.map(path => JSON.parse(readFileSync(path, 'utf8')))
  console.log(JSON.stringify({ capturedAt: data.capturedAt, results: score(entries, data.charts) }, null, 2))
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { blend, plurality, score }
