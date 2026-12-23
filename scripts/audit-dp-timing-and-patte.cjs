// Offline replay of the same V2 probabilities and additional DP 20 shown in Analysis.
// Run from the project root: node scripts/audit-dp-timing-and-patte.cjs [start end [extra charts.json]]
// Default window follows the Dec 11 occurrence-model update. It has already appeared in
// other project research: this is a past-only replay, not independent prospective evidence.
// Feed only local chart snapshots with { charts: { market: [[ISO, open, close], ...] } }.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const zlib = require('node:zlib')
const path = require('node:path')
require(path.resolve('research/dp_panel_v3/ts-loader.cjs'))
const { buildCombinedAnalysis } = require(path.resolve('src/lib/combined-prediction.ts'))
const { panelTypeDisplay } = require(path.resolve('src/lib/panel-type-display.ts'))
const display = p => panelTypeDisplay({ dpProbability:p, favored:p>0.5?'DP':'SP' })
for (const p of [null, undefined, NaN, Infinity, -1, 1.1, '0.2']) assert.equal(display(p), null)
assert.equal(panelTypeDisplay({dpProbability:0.2,favored:'DP'}), null)
assert.equal(display(0).odds, 'SP 100.0% · DP 0.0%')
assert.equal(display(0.5).badge, 'Even')
for (const p of [0.4995, 0.5001]) assert.equal(display(p).badge, 'Rounded tie')
const { getRecordISODate } = require(path.resolve('src/lib/db.ts'))
const { historicalCutoffISO } = require(path.resolve('src/lib/prediction-contract.ts'))
const { DAY_MARKETS, NIGHT_MARKETS } = require(path.resolve('src/lib/analysis-markets.ts'))
const { ALL_PANELS, DOUBLE_PANELS, calculateSutta, isTriple } = require(path.resolve('src/lib/predictor/panel-utils.ts'))
const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]
const legal = new Set(ALL_PANELS), doubles = new Set(DOUBLE_PANELS)
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const [start = '2026-12-12', end = '2026-12-17', ...extra] = process.argv.slice(2)
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s).toISOString().slice(0, 10) === s
assert(validDate(start) && validDate(end) && start <= end)
const histories = new Map(markets.map(m => [m, new Map()]))
function datedRow(market, iso, openPanel, closePanel) {
  const monday = new Date(iso + 'T00:00:00Z'), i = monday.getUTCDay()
  monday.setUTCDate(monday.getUTCDate() - (i + 6) % 7)
  const stamp = d => d.toISOString().slice(0, 10).split('-').reverse().join('/')
  const dateRangeStart = stamp(monday)
  monday.setUTCDate(monday.getUTCDate() + 6)
  const openSutta = calculateSutta(openPanel), closeSutta = calculateSutta(closePanel)
  const row = { id:market + '|' + iso, market, dateRangeStart, dateRangeEnd:stamp(monday),
    day:days[i], openPanel, closePanel, openSutta, closeSutta, jodi:String(openSutta)+closeSutta, savedAt:0 }
  assert.equal(getRecordISODate(row), iso)
  return row
}
for (const file of ['backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz',
                    'backtest_reports/2026-12-18-sutta-input.json', ...extra]) {
  let buf = fs.readFileSync(file)
  if (file.endsWith('.gz')) buf = zlib.gunzipSync(buf)
  const { charts } = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/,''))
  for (const market of markets) for (const [day, open, close] of charts[market] ?? []) {
    assert(validDate(day) && legal.has(open) && legal.has(close), 'Invalid draw ' + market + ' ' + day)
    const byDate = histories.get(market), old = byDate.get(day)
    if (old) assert(old.openPanel === open && old.closePanel === close, 'Conflicting draw ' + market + ' ' + day)
    else byDate.set(day, datedRow(market, day, open, close))
  }
}
const dates = [...new Set([...histories.values()].flatMap(m => [...m.keys()]))].sort()
assert(start >= dates[0] && end <= dates.at(-1), 'Requested window extends beyond archived outcomes')
const phases = ['open', 'closeBeforeOpen', 'closeAfterOpen']
const result = Object.fromEntries(phases.map(k=>[k,{draws:0, triples:0, dp:0, dpCalls:0, correctCalls:0,
  modelHits:0, frequencyHits:0, modelOnly:0, frequencyOnly:0, chanceHits:0, eligibleChanceHits:0,
  brierModel:0, brierDisplayed:0, logLossDisplayed:0, brierFrequency:0, brierFixed:0}]))
for (const target of dates.filter(d => start <= d && d <= end)) {
  const cutoff = historicalCutoffISO(target)
  const prior = Object.fromEntries(markets.map(m => [m,[...histories.get(m)]
    .filter(([d])=>d >= cutoff && d < target).sort(([a],[b])=>a.localeCompare(b)).map(([,r])=>r)]))
  for (const market of markets) {
    const actual = histories.get(market).get(target)
    if (!actual) continue
    const date = new Date(target+'T12:00:00+05:30'), own = prior[market]
    const forecast = (panel) => {
      const r = buildCombinedAnalysis(market, own, prior, date, null, panel,
        {suttaCount:5, includePanelTypeForecast:true})
      assert.equal(r.status, 'ready', market+' '+target+': '+r.reason)
      assert.equal(r.targetDate, target)
      return r
    }
    const before = forecast(null)
    const after = forecast(actual.openPanel) // only the same-market declared Open for adjusted Close
    assert.deepEqual(before.open.panelType, after.open.panelType)
    assert.deepEqual(before.prediction.additionalPanelPicks.open.dp.map(x=>x.panel),
      after.prediction.additionalPanelPicks.open.dp.map(x=>x.panel))
    for (const phase of phases) {
      const pred = phase === 'closeAfterOpen' ? after : before, side = phase==='open' ? 'open' : 'close'
      const field = side+'Panel', panel = actual[field], out = result[phase]
      const p = pred[side].panelType.dpProbability
      const card = panelTypeDisplay(pred[side].panelType)
      const shown = Number(card.odds.match(/DP ([\d.]+)%$/)[1])/100
      assert(Math.abs(shown-p)<=0.000500001)
      const picks = pred.prediction.additionalPanelPicks[side].dp.map(x=>x.panel)
      const blocked = new Set(pred[side].panelPicks.map(x=>x.panel))
      assert(new Set(picks).size === 20 && picks.length === 20 && picks.every(v=>doubles.has(v) && !blocked.has(v)))
      assert(Number.isFinite(p) && p>=0 && p<=1)
      // Predeclared simple alternative: same-market/side counts, trailing 365 days; canonical tie break.
      const since = new Date(Date.parse(target)-365*86400000).toISOString().slice(0,10)
      const counts = new Map(), observed = own.filter(r=>getRecordISODate(r)>=since && !isTriple(r[field]))
      for (const r of observed) counts.set(r[field], (counts.get(r[field]) ?? 0)+1)
      const nDP = observed.filter(r=>doubles.has(r[field])).length
      const q = (nDP+1)/(observed.length+4) // four pseudo-observations centered on 25%
      const elig = DOUBLE_PANELS.filter(x=>!blocked.has(x))
      const freq = [...elig].sort((a,b)=>(counts.get(b)??0)-(counts.get(a)??0)).slice(0,20)
      out.draws++
      if (isTriple(panel)) { out.triples++; continue } // product reports P(DP | SP or DP)
      const y = Number(doubles.has(panel))
      out.brierDisplayed+=(shown-y)**2
      out.logLossDisplayed-=y ? Math.log(shown) : Math.log1p(-shown)
      out.brierModel+=(p-y)**2; out.brierFrequency+=(q-y)**2; out.brierFixed+=(0.25-y)**2
      if (p>0.5) { out.dpCalls++; out.correctCalls+=y }
      if (!y) continue
      out.dp++
      const a = picks.includes(panel), b = freq.includes(panel)
      out.modelHits+=+a; out.frequencyHits+=+b; out.modelOnly+=+(a&&!b); out.frequencyOnly+=+(b&&!a)
      out.chanceHits+=20/90
      if (!blocked.has(panel)) out.eligibleChanceHits+=20/elig.length
    }
  }
}
for (const out of Object.values(result)) {
  assert(out.draws > out.triples, 'No scorable SP/DP outcomes')
  for (const k of ['brierModel','brierDisplayed','logLossDisplayed','brierFrequency','brierFixed'])
    out[k]=Number((out[k]/(out.draws-out.triples)).toFixed(6))
  for (const k of ['chanceHits','eligibleChanceHits']) out[k]=Number(out[k].toFixed(3))
}
console.log(JSON.stringify({start,end,markets:markets.length,result},null,2))
