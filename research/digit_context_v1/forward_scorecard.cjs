const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { liveInput } = require('../../scripts/sutta-top5-live-input.cjs')
const { frequencyAbsenceRule, score: scorePairs } = require('../../scripts/forward-digit-picks.cjs')
const { score: scoreOpenDigit } = require('./forward_open_single.cjs')
const { score: scoreCloseAbsence } = require('./forward_close_absence.cjs')
const { comparison: closePresentOffset } = require('./forward_close_present_offset.cjs')
const { score: scoreForum } = require('./forward_forum_digits.cjs')

const windows = [7, 30, 90, 180]
const ordinal = day => Date.parse(`${day}T00:00:00Z`) / 86400000
const dateKey = day => new Date(day * 86400000).toISOString().slice(0, 10)

function totals(value, count, changed) {
  const matched = value.matched ?? value.scored
  const baselineHits = value.baselineHits ?? value.v2Hits ?? value.oldHits
  const challengerHits = value.challengerHits ?? value.liveHits
  assert.equal(count, matched + value.pending + (value.correctedOpen ?? 0))
  assert.equal(challengerHits - baselineHits, value.wins - value.losses)
  return { registered: count, matched, pending: value.pending, correctedOpen: value.correctedOpen ?? 0,
    changedPicks: changed, baselineHits, challengerHits, netHits: challengerHits - baselineHits,
    wins: value.wins, losses: value.losses,
    baselineRate: matched ? baselineHits / matched : null, challengerRate: matched ? challengerHits / matched : null }
}

const differs = (oldPick, newPick) => String(oldPick) !== String(newPick)

function phaseTotals(entries, charts, type) {
  const rows = entries.flatMap(entry => entry.forecasts)
  if (type === 'forum') {
    const scores = scoreForum(entries, charts)
    return Object.fromEntries(Object.entries(scores).flatMap(([side, metrics]) => Object.entries(metrics).map(([mode, values]) => {
      const sameSide = rows.filter(row => row.side === side)
      const changed = sameSide.filter(row => differs(row.picks[mode].baseline, row.picks[mode].challenger)).length
      return [`${side}/${mode}`, totals(values, sameSide.length, changed)]
    })))
  }
  if (type === 'single') {
    return { 'open/single': totals(scoreOpenDigit(entries, charts), rows.length,
      rows.filter(row => differs(row.old, row.live)).length) }
  }
  if (type === 'close-absence' || type === 'close-present-offset') {
    const mode = type === 'close-present-offset' ? 'present' : 'absent'
    const comparison = mode === 'present' ? closePresentOffset : undefined
    return { [`close_known/${mode}`]: totals(scoreCloseAbsence(entries, charts, comparison), rows.length,
      rows.filter(row => differs(row.baseline, row.challenger)).length) }
  }
  const mode = type === 'open-absence' ? 'absent' : 'present'
  const phases = Object.entries(scorePairs(entries, charts)).filter(([channel]) => type !== 'open-absence' || channel === 'open')
  return Object.fromEntries(phases.map(([channel, values]) => {
    const selected = rows.filter(row => row.channel === channel)
    return [`${channel}/${mode}`, totals(values, selected.length,
      selected.filter(row => differs(row.v2, row.challenger)).length)]
  }))
}

function chartCoverage(charts, end) {
  const counts = new Map()
  for (const draws of Object.values(charts)) {
    const unique = new Set()
    for (const [day, open, close] of draws) {
      if (day > end || ordinal(day) <= ordinal(end) - Math.max(...windows)) continue
      assert(!unique.has(day), `Duplicate chart row ${day}`)
      unique.add(day)
      const totals = counts.get(day) ?? { open: 0, close: 0, panels: 0 }
      totals.open += Number(/^[0-9]{3}$/.test(open))
      totals.close += Number(/^[0-9]{3}$/.test(close))
      totals.panels = totals.open + totals.close
      counts.set(day, totals)
    }
  }
  const daily = Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)))
  const rolling = Object.fromEntries(windows.map(width => [width, Object.entries(daily)
    .filter(([day]) => ordinal(day) > ordinal(end) - width).reduce((sum, [, count]) => sum + count.panels, 0)]))
  return { daily, rolling }
}

function classify(entry) {
  if (typeof entry.policy === 'string') return [entry.policy, 'forum']
  if (entry.policy?.id === 'v2-panel-one-digit-open') return [entry.policy.id, 'single']
  if (entry.policy?.id === closePresentOffset.policy.id) return [entry.policy.id, 'close-present-offset']
  if (entry.policy?.fitSha256) return [entry.policy.id, 'close-absence']
  if (['v2-open-absence-residual-v1', frequencyAbsenceRule.id].includes(entry.rule?.id)) return [entry.rule.id, 'open-absence']
  assert.equal(entry.rule?.id, 'v2-production-pool-present-pair')
  return [entry.rule.id, 'present']
}

function buildScorecard(sources, charts, end) {
  const last = ordinal(end)
  assert(Number.isFinite(last) && dateKey(last) === end, 'Invalid scorecard end date')
  const groups = new Map()
  for (const entry of sources) {
    assert(Array.isArray(entry.forecasts) && entry.forecasts.length)
    const [id, type] = classify(entry)
    const group = groups.get(id) ?? { type, entries: [] }
    assert.equal(group.type, type)
    group.entries.push(entry)
    groups.set(id, group)
  }
  return Object.fromEntries([...groups].map(([id, { type, entries }]) => {
    // Validate the whole group before slicing it, including duplicates outside the displayed dates.
    phaseTotals(entries, {}, type)
    const dates = [...new Set(entries.flatMap(entry => entry.forecasts.map(row => row.date)))].sort()
    assert(dates.every(day => Number.isFinite(ordinal(day)) && dateKey(ordinal(day)) === day && day <= end))
    const slice = (start, endDate) => entries.map(entry => ({ ...entry,
      forecasts: entry.forecasts.filter(row => row.date >= start && row.date <= endDate) }))
    const daily = Object.fromEntries(dates.map(day => [day, phaseTotals(slice(day, day), charts, type)]))
    const rolling = Object.fromEntries(windows.map(width => {
      const start = dateKey(last - width + 1)
      return [width, { start, end, registeredDates: dates.filter(day => day >= start).length,
        scores: phaseTotals(slice(start, end), charts, type) }]
    }))
    return [id, { daily, rolling }]
  }))
}

async function main() {
  const [end, output, ...files] = process.argv.slice(2)
  assert(/^\d{4}-\d{2}-\d{2}$/.test(end ?? '') && output && files.length,
    'Use END OUTPUT REGISTRY [REGISTRY ...]')
  const entries = [], digests = {}
  for (const file of files) {
    const bytes = readFileSync(file)
    entries.push(JSON.parse(bytes))
    digests[file] = createHash('sha256').update(bytes).digest('hex')
  }
  const { charts, unavailable, capturedAt } = await liveInput('outcomes-partial')
  const policies = buildScorecard(entries, charts, end)
  writeFileSync(output, `${JSON.stringify({ capturedAt, unavailable, end, registries: digests,
    chartCoverage: chartCoverage(charts, end), policies }, null, 2)}\n`, { flag: 'wx' })
  console.log(`Scored ${Object.keys(policies).length} policy ledgers on one chart capture`)
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { buildScorecard, chartCoverage }
