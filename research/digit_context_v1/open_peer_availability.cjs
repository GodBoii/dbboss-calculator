const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
const { record } = require('./forward_open_single.cjs')
const { POOLED_ANALYSIS_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { MARKET_TIMINGS } = require('../../src/lib/market-schedule.ts')
const { predictPanelOpenDigit } = require('../../src/lib/one-digit-open-panel.ts')
const model = require('../../src/lib/one-digit-open-panel-fit.json')
const fixtures = require('../../scripts/fixtures/open-digit-panel-likelihood.json')

const lags = [0, 15, 30, 60, 120]
const slots = POOLED_ANALYSIS_MARKETS.flatMap(market => [
  { market, field: 'openPanel', minute: MARKET_TIMINGS[market].openMinutes },
  { market, field: 'closePanel', minute: MARKET_TIMINGS[market].closeMinutes },
]).sort((a, b) => a.minute - b.minute || a.market.localeCompare(b.market))

function restrict(histories, market, date, extraDelay, dropLast = false) {
  const cutoff = MARKET_TIMINGS[market].openMinutes - 45 - extraDelay
  const fields = new Map()
  const eligible = slots.filter(slot => slot.market !== market && slot.minute < cutoff &&
    histories[slot.market].some(row => row.dateRangeEnd === date && row[slot.field]))
  if (dropLast) eligible.pop()
  for (const { market: source, field } of eligible) {
    const existing = fields.get(source) ?? new Set()
    existing.add(field)
    fields.set(source, existing)
  }
  const revised = Object.fromEntries(Object.entries(histories).map(([name, records]) => [name,
    records.map(row => row.dateRangeEnd === date ? { ...row,
      openPanel: fields.get(name)?.has('openPanel') ? row.openPanel : '',
      closePanel: fields.get(name)?.has('closePanel') ? row.closePanel : '',
    } : row)]))
  return { histories: revised, peerPanels: eligible.length }
}

function summary(rows, key) {
  const totals = { panels: rows.length, anyPeer: 0, usesPanelModel: 0, changedFromFull: 0, baselineHits: 0,
    hits: 0, winsVsFallback: 0, lossesVsFallback: 0, winsVsFull: 0, lossesVsFull: 0 }
  for (const row of rows) {
    const value = row.scenarios[key]
    const full = row.scenarios.delay0.hit
    totals.anyPeer += Number(value.peerPanels > 0)
    totals.usesPanelModel += Number(value.usedModel)
    totals.changedFromFull += Number(value.digit !== row.scenarios.delay0.digit)
    totals.baselineHits += Number(row.fallbackHit)
    totals.hits += Number(value.hit)
    totals.winsVsFallback += Number(value.hit && !row.fallbackHit)
    totals.lossesVsFallback += Number(!value.hit && row.fallbackHit)
    totals.winsVsFull += Number(value.hit && !full)
    totals.lossesVsFull += Number(!value.hit && full)
  }
  return totals
}

function study(charts) {
  const histories = Object.fromEntries(Object.entries(charts).map(([market, rows]) => [market, rows.map(row => record(market, row))]))
  const rows = fixtures.map(row => {
    const actual = charts[row.market].find(([day]) => day === row.date)?.[1]
    assert(actual, `${row.market}/${row.date}`)
    const contains = digit => actual.includes(String(digit))
    function predictWith({ histories: censored, peerPanels }) {
      const picked = predictPanelOpenDigit(row.market, row.date, censored, row.probabilities)
      const digit = picked ?? row.baseline
      return { digit, hit: contains(digit), usedModel: picked !== null, peerPanels }
    }
    const scenarios = Object.fromEntries(lags.map(minutes => [`delay${minutes}`,
      predictWith(restrict(histories, row.market, row.date, minutes))]))
    scenarios.withoutLatest = predictWith(restrict(histories, row.market, row.date, 0, true))
    assert.equal(scenarios.delay0.digit, row.expected, `${row.market}/${row.date}`)
    return { market: row.market, date: row.date, fallbackHit: contains(row.baseline), scenarios }
  })
  const byScenario = part => Object.fromEntries(Object.keys(rows[0].scenarios).map(key => [key, summary(part, key)]))
  return { panels: rows.length, all: byScenario(rows), dates: Object.fromEntries([...new Set(rows.map(row => row.date))].sort()
    .map(day => [day, byScenario(rows.filter(row => row.date === day))])) }
}

function consensusPick(votes, baseline) {
  const counts = new Map()
  for (const vote of votes) if (vote !== null) counts.set(vote, (counts.get(vote) ?? 0) + 1)
  return [...counts].find(([, count]) => count >= 3)?.[0] ?? baseline
}

function consensusStudy(charts, rows) {
  const histories = Object.fromEntries(Object.entries(charts).map(([market, draws]) => [market, draws.map(row => record(market, row))]))
  const seen = new Set()
  const daily = {}
  for (const row of rows) {
    const { market, date, probabilities, panel, baseline } = row
    const key = `${market}|${date}`
    assert(!seen.has(key))
    seen.add(key)
    assert.equal(panel, charts[market].find(([day]) => day === date)?.[1], key)
    assert(probabilities.length === 10 && probabilities.every(p => Number.isFinite(p) && p >= 0 && p <= 1))
    const views = [15, 30, 60].map(minutes => restrict(histories, market, date, minutes))
    views.push(restrict(histories, market, date, 0, true))
    const votes = views.map(view => predictPanelOpenDigit(market, date, view.histories, probabilities))
    const choice = consensusPick(votes, baseline)
    const old = panel.includes(String(baseline)), next = panel.includes(String(choice))
    const count = daily[date] ?? { panels: 0, changed: 0, baselineHits: 0, challengerHits: 0, wins: 0, losses: 0 }
    count.panels++
    count.changed += Number(choice !== baseline)
    count.baselineHits += Number(old)
    count.challengerHits += Number(next)
    count.wins += Number(next && !old)
    count.losses += Number(old && !next)
    daily[date] = count
  }
  const totals = Object.values(daily).reduce((all, row) => Object.fromEntries(Object.entries(row)
    .map(([key, value]) => [key, (all[key] ?? 0) + value])), {})
  return { totals, daily }
}

function extensionRows(path, chartSha256) {
  const [header, ...ledger] = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(JSON.parse)
  assert.equal(header.sha256, chartSha256)
  assert(header.releasedOpenSingle && !header.closeOnly && !header.closeAfterOpen)
  assert(header.start > '2026-12-07')
  return ledger.filter(row => row.side === 'open').map(row => {
    assert.equal(row.distribution.length, header.panels.length)
    const probabilities = Array.from({ length: 10 }, (_, digit) => header.panels.reduce((sum, panel, index) =>
      sum + (panel.includes(String(digit)) ? row.distribution[index] : 0), 0))
    return { ...row, probabilities, baseline: row.baseline.single }
  })
}

if (require.main === module) {
  const path = process.argv[2]
  assert(path, 'Use FROZEN_CHARTS.json.gz')
  const bytes = readFileSync(path)
  const chartSha256 = createHash('sha256').update(bytes).digest('hex')
  const { charts } = JSON.parse(gunzipSync(bytes))
  const [mode, ledger] = process.argv.slice(3)
  if (mode === 'consensus') {
    const rows = ledger ? extensionRows(ledger, chartSha256) : fixtures.map(row => ({ ...row,
      panel: charts[row.market].find(([day]) => day === row.date)?.[1], baseline: row.expected }))
    if (!ledger) assert.equal(chartSha256, model.chartSha256)
    assert(rows.length > 0)
    console.log(JSON.stringify({ chartSha256, policy: 'at least three of four censored views agree; otherwise released V2',
      views: ['15 additional minutes', '30 additional minutes', '60 additional minutes', 'latest eligible peer removed'],
      ...consensusStudy(charts, rows) }, null, 2))
  } else {
    assert.equal(chartSha256, model.chartSha256)
    console.log(JSON.stringify({ chartSha256, fallback: 'fixed archived adaptive V2 pick', ...study(charts) }, null, 2))
  }
}

module.exports = { consensusPick, restrict, study }
