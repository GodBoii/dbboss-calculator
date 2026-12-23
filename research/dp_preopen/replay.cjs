// Run from repository root. Optional shard index and count split by date.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')
require('../dp_panel_v3/ts-loader.cjs')
const { record } = require('../digit_context_v1/forward_open_single.cjs')
const { buildCombinedAnalysis } = require('../../src/lib/combined-prediction.ts')
const { DAY_MARKETS, NIGHT_MARKETS } = require('../../src/lib/analysis-markets.ts')
const { historicalCutoffISO } = require('../../src/lib/prediction-contract.ts')
const { ALL_PANELS } = require('../../src/lib/predictor/panel-utils.ts')

const transfer = process.argv.includes('--transfer')
const extension = process.argv.includes('--extension')
const exact = transfer || extension || process.argv.includes('--exact')
const recent = exact && process.argv.includes('--recent')
const long = (exact && !recent) || process.argv.includes('--long') || process.argv.includes('--history')
const [index = 0, count = 1] = process.argv.slice(2).filter(a => !a.startsWith('--')).map(Number)
assert(Number.isInteger(index) && Number.isInteger(count) && index >= 0 && index < count)
const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]
const history = Object.fromEntries(markets.map(m => [m, new Map()]))
const extra = new Set()
for (const file of ['2026-12-04/panel-top40-dec05-chart.json.gz', '2026-12-18-sutta-input.json']) {
  const bytes = readFileSync('backtest_reports/' + file)
  const { charts } = JSON.parse((file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString().replace(/^\uFEFF/, ''))
  for (const m of markets) for (const row of charts[m] ?? []) {
    const r = record(m, row)
    assert(r.openSutta >= 0 && r.closeSutta >= 0)
    if (history[m].has(row[0])) assert.deepEqual(history[m].get(row[0]), r)
    history[m].set(row[0], r)
  }
}

if (long) {
  const older = readFileSync('research/dp_only_v1/chart_rows.csv', 'utf8').trim().split(/\r?\n/).slice(1)
  const conflicts = new Set()
  for (const line of older) {
    const [day, m, open, close] = line.split(',')
    if (!markets.includes(m)) continue
    const current = history[m].get(day)
    if (current && (current.openPanel !== open || current.closePanel !== close)) conflicts.add(m)
  }
  assert.deepEqual([...conflicts], ['Supreme Night'])
  for (const line of older) {
    const [day, m, open, close] = line.split(',')
    if (transfer && !markets.includes(m)) {
      extra.add(m)
      history[m] ??= new Map()
      const row = record(m, [day, open, close])
      assert(row.openSutta >= 0 && row.closeSutta >= 0 && !history[m].has(day))
      history[m].set(day, row)
      continue
    }
    if (!markets.includes(m) || conflicts.has(m) || history[m].has(day)) continue
    const r = record(m, [day, open, close])
    assert(r.openSutta >= 0 && r.closeSutta >= 0)
    history[m].set(day, r)
  }
}
if (transfer) assert.equal(extra.size, 8)
if (extension) {
  for (const [day, m, open, close] of JSON.parse(readFileSync(process.env.DP_EXTENSION, 'utf8')).rows) {
    assert(markets.includes(m) && day > '2026-12-17' && day <= '2026-12-22' && !history[m].has(day))
    history[m].set(day, record(m, [day, open, close]))
  }
}
const types = ALL_PANELS.map(p => new Set(p).size)
function summarize(side, past) {
  const probs = side.panelProbabilities
  assert(probs.length === types.length && probs.every(p => Number.isFinite(p) && p >= 0))
  const total = a => a.reduce((s, p) => s + p, 0)
  const mass = group => total(probs.filter((_, i) => types[i] === group))
  const dp = mass(2), sp = mass(3)
  assert(dp > 0 && sp > 0)
  const recent = new Set(past.slice(-30))
  function shape(kind) {
    const ids = types.flatMap((t, i) => t === kind ? [i] : [])
    const conditional = ids.map(i => probs[i] / (kind === 2 ? dp : sp))
    const repeats = ids.map(i => Number(recent.has(ALL_PANELS[i])))
    return [
      ids.length * total(conditional.map(p => p * p)) - 1,
      total([...conditional].sort((a,b) => b-a).slice(0, 10)) * ids.length / 10,
      total(conditional.map((p,i) => p * repeats[i])) - total(repeats) / ids.length,
    ]
  }
  return [side.panelType.dpProbability, dp / (dp + sp), ...shape(2), ...shape(3)]
}

function panelOrder(result, side) {
  assert.equal(result.status, 'ready', result.reason)
  const top = result[side].panelPicks.map(x => x.panel)
  const picks = result.prediction.additionalPanelPicks[side].dp.map(x => x.panel)
  assert.equal(top.length, 10)
  assert.equal(picks.length, 20)
  assert.equal(new Set([...top, ...picks]).size, 30)
  assert(picks.every(p => new Set(p).size === 2))
  const full = result[side].rankedPanels.map(x => x.panel).filter(p => new Set(p).size === 2)
  assert.equal(new Set(full).size, 90)
  return { top, picks, full }
}

const dates = [...new Set(Object.values(history).flatMap(rows => [...rows.keys()]))].sort()
for (const [i, day] of dates.entries()) {
  if (process.argv.includes('--history')) {
    for (const m of markets) {
      const row = history[m].get(day)
      if (row) console.log([day, m, row.openPanel, row.closePanel].join(','))
    }
    continue
  }
  if (extension ? day <= '2026-12-17' : day > '2026-12-17') continue
  if (day < (long ? '2020-01-01' : '2025-07-01') || i % count !== index) continue
  if (transfer && day < '2025-01-01') continue
  if (exact && day < '2023-01-01') continue
  if (recent && day < '2026-09-01') continue
  const cutoff = historicalCutoffISO(day)
  const past = m => dates.filter(d => d >= cutoff && d < day && history[m].has(d)).map(d => history[m].get(d))
  const prior = Object.fromEntries(markets.map(m => [m, past(m)]))
  for (const market of transfer ? extra : markets) {
    const actual = history[market].get(day), own = transfer ? past(market) : prior[market]
    if (!actual || own.length < 180) continue
    if (exact) {
      // Only DP outcomes can hit a DP-only list. Stage selection never enters the predictor.
      const open = new Set(actual.openPanel).size === 2
      const close = new Set(actual.closePanel).size === 2
      if (!open && !close) continue
      const run = panel => {
        const result = buildCombinedAnalysis(market, own, transfer ? {...prior, [market]:own} : prior, new Date(day + 'T12:00:00+05:30'),
          null, panel, { suttaCount:5, includePanelTypeForecast:true, useMarketCalendar:false,
            additionalDpPolicy: process.argv.includes('--frontend') ? undefined : 'original' })
        assert.equal(result.targetDate, day)
        assert.equal(result.prediction.declaredOpenPanel, panel)
        return result
      }
      const before = run(null)
      console.log(JSON.stringify({ day, market,
        open: open ? panelOrder(before, 'open') : undefined,
        close: close ? panelOrder(before, 'close') : undefined,
        after: close ? panelOrder(run(actual.openPanel), 'close') : undefined }))
      continue
    }
    const r = buildCombinedAnalysis(market, own, prior, new Date(day + 'T12:00:00+05:30'), null, null,
      { includePanelProbabilities:true, includePanelTypeForecast:true, suttaCount:5, useMarketCalendar:false })
    assert.equal(r.status, 'ready', r.reason)
    assert.equal(r.targetDate, day)
    assert.equal(r.prediction.declaredOpenPanel, null)
    const features = ['open','close'].map(s => summarize(r[s], own.map(row => row[s+'Panel'])))
    const outcomes = [actual.openPanel, actual.closePanel].map(p => new Set(p).size)
    console.log(JSON.stringify({ day, market, features, outcomes }))
  }
}
