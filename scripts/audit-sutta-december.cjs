/* eslint-disable @typescript-eslint/no-require-imports -- The project TypeScript loader installs CommonJS hooks before importing production modules. */
/* Replay completed dates or produce pre-Open lists for a pending market. */
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
require('../research/dp_panel_v3/ts-loader.cjs')
const { record } = require('../research/digit_context_v1/forward_open_single.cjs')
const { POOLED_ANALYSIS_MARKETS, DAY_MARKETS, NIGHT_MARKETS } = require('../src/lib/analysis-markets.ts')
const { calculateSutta } = require('../src/lib/predictor/panel-utils.ts')
const { historicalCutoffISO } = require('../src/lib/prediction-contract.ts')
const { buildCombinedAnalysis } = require('../src/lib/combined-prediction.ts')
const { buildOpenSuttaRanking, buildCloseSuttaRanking, v1TopFiveRanking } = require('../src/lib/sutta-model/production.ts')
const { marketOpenFive, marketCloseFive } = require('../src/lib/sutta-model/market-top5.ts')

function loadCharts(input) {
  const { charts } = JSON.parse(readFileSync(input, 'utf8'))
  return Object.fromEntries([...DAY_MARKETS, ...NIGHT_MARKETS].map(market => {
    let last = ''
    const history = charts[market].map(row => {
      const draw = record(market, row)
      assert(row[0] > last && draw.openSutta >= 0 && draw.closeSutta >= 0, market + ' ' + row[0])
      last = row[0]
      return { ...draw, iso: last }
    })
    return [market, history]
  }))
}

function digits(picks) {
  const order = picks.map(p => p.sutta).join('')
  assert.equal([...order].sort().join(''), '0123456789')
  return order
}

function forecast(charts, market, iso, panel = null) {
  const date = new Date(iso + 'T12:00:00+05:30')
  const prior = name => charts[name].filter(r => r.iso < iso)
  const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, prior(name)]))
  const history = prior(market)
  const local = history.filter(r => r.iso >= historicalCutoffISO(iso))
  assert(local.length > 180)
  const combined = beforeTopFiveSwap => {
    const result = buildCombinedAnalysis(market, history, pool, date, null, panel, { suttaCount: 5, beforeTopFiveSwap })
    assert.equal(result.status, 'ready', result.reason)
    assert.equal(result.targetDate, iso)
    return result
  }
  const current = combined(false)
  const routed = combined(true)
  return (panel ? ['close'] : ['open', 'close']).map(side => {
    const open = side === 'open'
    const known = panel !== null
    const base = open ? buildOpenSuttaRanking([], {}, local, market, date, pool)
      : buildCloseSuttaRanking([], {}, local, market, known ? calculateSutta(panel) : null, pool, date)
    const before = open ? marketOpenFive('v1', market, base)
      : marketCloseFive('v1', market, base, local, iso, known)
    const live = v1TopFiveRanking(side, market, base, local, pool, date, known, panel)
    return {
      market, date: iso, phase: known ? 'adjusted' : side,
      v1: digits(live), v2: digits(current[side].topFiveSuttas),
      before1: digits(before), before2: digits(routed[side].topFiveSuttas),
    }
  })
}

if (require.main === module) {
  const [input, start, mode, ...markets] = process.argv.slice(2)
  const pending = mode === '--pending'
  const end = pending ? start : mode
  if (pending) assert(markets.length > 0, 'Specify pending markets')
  assert.equal(new Set(markets).size, markets.length)
  for (const iso of [start, end]) assert.equal(new Date(iso).toISOString().slice(0, 10), iso)
  assert(start <= end)
  const charts = loadCharts(input)
  for (const market of markets.length ? markets : Object.keys(charts)) {
    if (pending) {
      assert(charts[market].at(-1).iso < start, 'Already completed: ' + market)
      for (const result of forecast(charts, market, start)) console.log(JSON.stringify(result))
      continue
    }
    for (const row of charts[market]) {
      if (row.iso < start || row.iso > end) continue
      for (const result of [...forecast(charts, market, row.iso), ...forecast(charts, market, row.iso, row.openPanel)]) {
        console.log(JSON.stringify(result))
      }
    }
  }
}
module.exports = { loadCharts, forecast }
