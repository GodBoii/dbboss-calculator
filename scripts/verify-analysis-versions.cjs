/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict")
const fs = require("node:fs")
const crypto = require("node:crypto")
const path = require("node:path")
require("../research/dp_panel_v3/ts-loader.cjs")
const { analyzeMarket, computeJodiAnalysis, buildContextFromResult, ALL_PANELS, calculateSutta } = require("../src/lib/predictor.ts")
const { buildOpenSuttaRanking, buildCloseSuttaRanking, buildJodis } = require("../src/lib/sutta-model/production.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { buildCombinedSuttaAccuracy } = require("../src/lib/combined-accuracy.ts")
const { suttaRanking } = require("../src/lib/sutta-model/top5.ts")
const { improveJodiClosePicks } = require("../src/lib/predictor/jodi-close-picks.ts")
const { runMarketBacktest } = require("../src/lib/backtest.ts")

const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/analysis-v1-baseline.json"))).cases
const reference = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/analysis-combined-baseline.json")))
const selectiveReference = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/combined-selective-endpoints.json")))
const source = fs.readFileSync(path.join(__dirname, "..", reference.source), "utf8").replace(/\r\n/g, "\n")
assert.equal(crypto.createHash("sha256").update(source).digest("hex"), reference.sourceLF_SHA256, "Frozen source data changed")
const legal = new Set(ALL_PANELS)
const baselinePolicy = { panelPolicy: "baseline" }
const byKey = new Map()
for (const line of source.trim().split("\n").slice(1)) {
  const [date, market, open, close] = line.split(",")
  if (!legal.has(open) || !legal.has(close)) continue
  const monday = new Date(`${date}T00:00:00Z`)
  const day = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][monday.getUTCDay()]
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  const start = `${String(monday.getUTCDate()).padStart(2,"0")}/${String(monday.getUTCMonth()+1).padStart(2,"0")}/${monday.getUTCFullYear()}`
  const record = {id:`${market}|${start}|${day}`,market,dateRangeStart:start,dateRangeEnd:date,day,openPanel:open,closePanel:close,openSutta:calculateSutta(open),closeSutta:calculateSutta(close),jodi:`${calculateSutta(open)}${calculateSutta(close)}`,savedAt:0}
  const key = `${market}|${date}`
  if (byKey.has(key)) assert.deepEqual(byKey.get(key).record,record)
  byKey.set(key,{date,market,open,close,record})
}
const events = [...byKey.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.market.localeCompare(b.market))

function histories(date) {
  const out = {}
  for (const event of events) if (event.date < date && event.date >= historicalCutoffISO(date)) (out[event.market] ??= []).push(event.record)
  return out
}

function expected(row, channel, task) {
  const approved = row.market === "Sridevi" && channel === "open"
    || row.market === "Rajdhani Night" && channel === "close_pre" && task === "sp30"
  if (approved) {
    const selective = selectiveReference.cases.find(c => c.market === row.market && c.date === row.date && c.channel === channel)
    assert(selective?.expected[task], `Missing approved selective fixture: ${row.market}/${row.date}/${channel}/${task}`)
    return selective.expected[task]
  }
  const match = reference.cases.find(c=>c.market===row.market&&c.date===row.date)
  assert(match, "Missing frozen combined case")
  return match.channels[channel][task]
}

let parity = 0
for (const fixture of fixtures) {
  const all = histories(fixture.date), prior = all[fixture.market]
  const actual = events.find(e=>e.market===fixture.market&&e.date===fixture.date)
  const date = new Date(`${fixture.date}T12:00:00+05:30`)
  const prediction = analyzeMarket(fixture.market,prior,all,date,baselinePolicy)
  const adjusted = computeJodiAnalysis(actual.record.openSutta,actual.open,prior,buildContextFromResult(prediction),prediction.closeDpKindContext)
  const payload = {prediction,adjusted,open:buildOpenSuttaRanking(prediction.openPicks,prediction.openSuttaDroughts,prior,fixture.market,date,all),close:buildCloseSuttaRanking(prediction.closePicks,prediction.closeSuttaDroughts,prior,fixture.market,null,all,date)}
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'),fixture.sha256,`V1 changed: ${fixture.market}/${fixture.date}`)
  const before = JSON.stringify({ prior, all })
  const row = fixture
  const pre = buildCombinedAnalysis(fixture.market,prior,all,date,null,null,baselinePolicy)
  const known = buildCombinedAnalysis(fixture.market,prior,all,date,actual.record.openSutta,actual.open,baselinePolicy)
  assert.equal(pre.status,'ready'); assert.equal(known.status,'ready')
  for (const [side,channel,analysis] of [['open','open',pre],['close','close_pre',pre],['close','close_known',known]]) {
    for(const [field,task] of [['panelPicks','all10'],['spPicks','sp30'],['dpPicks','dp20']]) {
      assert.deepEqual(analysis[side][field].map(p=>p.panel),expected(row,channel,task),`${fixture.market}/${channel}/${task} differs from frozen research`)
      assert.equal(new Set(analysis[side][field].map(p=>p.panel)).size,analysis[side][field].length)
      parity++
    }
    assert.equal(new Set(analysis[side].suttas.map(p=>p.sutta)).size,10)
    assert(Math.abs(analysis[side].suttas.reduce((s,p)=>s+p.probabilityPct,0)-100)<1e-8)
  }
  assert.deepEqual(pre.open,known.open,'Known Open affected the Open prediction')
  for(const count of [1,4,6,10])assert.equal(buildJodis(pre.open.suttas.slice(0,count),pre.close.suttas.slice(0,count)).length,count*count)
  assert.equal(JSON.stringify({prior,all}),before,'V2 mutated shared V1 inputs')
}
const sample=fixtures.find(f=>f.market==='Kalyan')
const all=histories(sample.date), prior=all.Kalyan, date=new Date(`${sample.date}T12:00:00+05:30`)
assert.equal(buildCombinedAnalysis('Kalyan',prior.slice(-50),all,date).status,'unavailable')
assert.equal(buildCombinedAnalysis('Kalyan',prior,all,date,12).status,'unavailable')
const poisoned=[...prior,{...prior[0],dateRangeStart:'01/01/2030',openPanel:'111',closePanel:'222',jodi:'36'}]
assert.deepEqual(buildCombinedAnalysis('Kalyan',prior,all,date),buildCombinedAnalysis('Kalyan',poisoned,all,date),'Future row changed V2')
const zero=buildCombinedAnalysis('Kalyan',prior,all,date,0)
assert.equal(zero.status,'ready');assert.equal(zero.knownOpenSutta,0)

for (const iso of ["2026-10-05", "2026-10-09", "2026-10-10", "2026-10-11"]) {
  const market = "Kalyan"
  const history = histories(iso)
  const own = history[market]
  const target = new Date(`${iso}T12:00:00+05:30`)
  const v1 = analyzeMarket(market, own, history, target)
  const v2 = buildCombinedAnalysis(market, own, history, target)
  assert.equal(v2.status, "ready")
  assert.equal(v1.combinedPanelShortlist, undefined)
  assert.equal(v1.panelShortlist40, undefined)
  assert.equal(v2.prediction.combinedPanelShortlist, undefined)
  const variants = [
    buildCombinedAnalysis(market, own, history, target, null, null, { includeLegacyPanelShortlists: true }),
    buildCombinedAnalysis(market, own, history, target, null, "550", { includeLegacyPanelShortlists: true }),
  ]
  for (const combined of variants) {
    assert.equal(combined.status, "ready")
    const fitted = combined.prediction.fittedCloseShortlist
    if (iso === "2026-10-05") {
      assert.equal(fitted.length, 60)
      assert.equal(new Set(fitted).size, 60)
      assert(fitted.every(panel => legal.has(panel)))
      assert.notDeepEqual(fitted, combined.prediction.combinedPanelShortlist.close)
    } else {
      assert.equal(fitted, undefined)
    }
    for (const side of ["open", "close"]) {
      const top40 = combined.prediction.panelShortlist40[side]
      assert.equal(top40.length, 40)
      assert.equal(new Set(top40).size, 40)
      assert(top40.every(panel => legal.has(panel)))
      const shortlist = combined.prediction.combinedPanelShortlist[side]
      const expected40 = side === "close" && combined.knownOpenSutta === null
        ? (fitted ?? combined.close.rankedPanels.map(pick => pick.panel)).slice(0, 40)
        : shortlist.slice(0, 40)
      assert.deepEqual(top40, expected40)
      assert.equal(shortlist.length, 60)
      assert.equal(new Set(shortlist).size, 60)
      assert(shortlist.every(panel => legal.has(panel)))
      const { panelPicks, spPicks, dpPicks, rankedPanels } = combined[side]
      const top = panelPicks.map(pick => pick.panel)
      const expected = [...top]
      for (const [picks, size] of [[spPicks, 3], [dpPicks, 2]]) {
        const eligible = new Set([...picks, ...rankedPanels]
          .map(pick => pick.panel).filter(panel => !top.includes(panel) && new Set(panel).size === size))
        expected.push(...[...eligible].slice(0, picks.length))
      }
      assert.deepEqual(shortlist, expected)
      const { sp, dp } = combined.prediction.additionalPanelPicks[side]
      assert.deepEqual([...top, ...sp.map(pick => pick.panel), ...dp.map(pick => pick.panel)], shortlist)
      assert([...panelPicks, ...spPicks, ...dpPicks].every(pick => shortlist.includes(pick.panel)))
    }
  }
  assert.deepEqual(v2.prediction.panelShortlist40, variants[0].prediction.panelShortlist40)
  assert.deepEqual(variants[0].prediction.panelShortlist40.open, variants[1].prediction.panelShortlist40.open)
  for (const prediction of [v1, v2.prediction]) {
    assert.equal(prediction.closePanelModel, iso === "2026-10-05" ? "pooled-pre-open" : "legacy-pre-open")
    for (const side of ["open", "close"]) {
      const panels = prediction.spPanelPicks[side].map(pick => pick.panel)
      assert.equal(new Set(panels).size, 30)
      assert(panels.every(panel => legal.has(panel) && new Set(panel).size === 3))
    }
  }
  const oldV1 = analyzeMarket(market, own, history, target, baselinePolicy)
  const oldV2 = buildCombinedAnalysis(market, own, history, target, null, null, baselinePolicy)
  assert.equal(oldV2.prediction.panelShortlist40, undefined)
  assert.equal(v2.prediction.fittedCloseShortlist, undefined)
  assert.deepEqual(variants[0].close, v2.close)
  if (iso === "2026-10-05") {
    assert.notDeepEqual(variants[0].prediction.fittedCloseShortlist, variants[1].prediction.fittedCloseShortlist)
    const previousOpenDp = buildCombinedAnalysis(market, own, history, target, null, null, { openDpPolicy: "baseline" })
    assert.equal(previousOpenDp.status, "ready")
    assert.notDeepEqual(v2.open.dpPicks.map(pick => pick.panel), previousOpenDp.open.dpPicks.map(pick => pick.panel))
    assert.deepEqual(v2.open.dpPicks, v2.prediction.openDpPicks)
    assert.deepEqual(variants[1].open.dpPicks, v2.open.dpPicks)
    const digitOnly = buildCombinedAnalysis(market, own, history, target, 0, null, { includeLegacyPanelShortlists: true })
    assert.equal(digitOnly.status, "ready")
    assert.equal(digitOnly.prediction.fittedCloseShortlist, undefined)
    assert.equal(new Set(digitOnly.prediction.panelShortlist40.close).size, 40)
  }
  for (const [current, old] of [[v1, oldV1], [v2.prediction, oldV2.prediction]]) {
    assert.deepEqual(current.openPicks, old.openPicks)
    assert.deepEqual(current.closePicks, old.closePicks)
    if (iso !== "2026-10-05") assert.deepEqual(current.closePanelPicks, old.closePanelPicks)
  }
}
const accuracy = buildCombinedSuttaAccuracy("Kalyan", prior, all, 5)
const suttaOnlyAccuracy = buildCombinedSuttaAccuracy("Kalyan", prior, all, 5, new Map(), "sutta")
assert(accuracy && accuracy.drawsTested > 0)
assert.equal(suttaOnlyAccuracy.drawsTested, accuracy.drawsTested)
assert.deepEqual(suttaOnlyAccuracy.panelShortlist40, accuracy.panelShortlist40)
assert.deepEqual(suttaOnlyAccuracy.open, accuracy.open)
assert.deepEqual(suttaOnlyAccuracy.close, accuracy.close)
const shortlistHits = { open: 0, close: 0, adjustedClose: 0 }
let digitCloseHits = 0
let digitJodiHits = 0
let differentRankings = 0
for (const row of events.filter(row => row.market === "Kalyan" && row.date >= accuracy.startDate && row.date <= accuracy.endDate)) {
  const pool = histories(row.date)
  const target = new Date(`${row.date}T12:00:00+05:30`)
  const pre = buildCombinedAnalysis("Kalyan", pool.Kalyan, pool, target, null, null, { suttaCount: 5 })
  const known = buildCombinedAnalysis("Kalyan", pool.Kalyan, pool, target, null, row.open)
  const digit = buildCombinedAnalysis("Kalyan", pool.Kalyan, pool, target, calculateSutta(row.open))
  assert.equal(pre.status, "ready")
  assert.equal(known.status, "ready")
  assert.equal(digit.status, "ready")
  const actualOpen = calculateSutta(row.open)
  const actualClose = calculateSutta(row.close)
  assert.equal(digit.knownOpenSutta, actualOpen)
  assert.equal(digit.prediction.declaredOpenPanel, null)
  differentRankings += Number(digit.close.suttas.slice(0, 5).map(pick => pick.sutta).join() !==
    known.close.suttas.slice(0, 5).map(pick => pick.sutta).join())
  const closeHit = digit.close.suttas.slice(0, 5).some(pick => pick.sutta === actualClose)
  digitCloseHits += Number(closeHit)
  digitJodiHits += Number(closeHit && suttaRanking(pre.open, 5).slice(0, 5).some(pick => pick.sutta === actualOpen))
  shortlistHits.open += Number(pre.prediction.panelShortlist40.open.includes(row.open))
  shortlistHits.close += Number(pre.prediction.panelShortlist40.close.includes(row.close))
  shortlistHits.adjustedClose += Number(known.prediction.panelShortlist40.close.includes(row.close))
}
assert(differentRankings > 0)
assert.equal(suttaOnlyAccuracy.adjustedClose.hits, digitCloseHits)
assert.equal(suttaOnlyAccuracy.adjustedJodi.hits, digitJodiHits)
for (const [channel, total] of Object.entries(shortlistHits)) assert.equal(accuracy.panelShortlist40[channel].hits, total)
const monday = new Date("2026-10-05T12:00:00+05:30")
const pool = histories("2026-10-05")
const kalyan = pool.Kalyan
const confirmed = analyzeMarket("Kalyan", kalyan, pool, monday, { knownOpenPanel: "550" })
const partial = { ...kalyan.at(-1), id: "Kalyan|2026-10-05", dateRangeStart: "05/10/2026", day: "Monday",
  dateRangeEnd: "2026-10-05", openPanel: "550", openSutta: 0, closePanel: "", jodi: "", closeSutta: -1 }
const detected = analyzeMarket("Kalyan", [...kalyan, partial], pool, monday)
assert.equal(confirmed.closePanelModel, "top10-with-open")
assert.deepEqual(confirmed, detected)
assert.notDeepEqual(confirmed.closeDpPicks, analyzeMarket("Kalyan", kalyan, pool, monday).closeDpPicks)

let revisedV1 = 0, revisedV2 = 0
for (const fixture of fixtures) {
  const { market, date: iso } = fixture
  const history = histories(iso)
  const own = history[market]
  const actual = events.find(event => event.market === market && event.date === iso)
  const date = new Date(`${iso}T12:00:00+05:30`)
  const started = analyzeMarket(market, own, history, date)
  const original = computeJodiAnalysis(actual.record.openSutta, actual.open, own,
    buildContextFromResult(started), started.closeDpKindContext, { includeFullPanelOrder: true })
  const improved = improveJodiClosePicks(original, market, own, history, date)
  const previous = buildCombinedAnalysis(market, own, history, date, null, actual.open, baselinePolicy)
  const current = buildCombinedAnalysis(market, own, history, date, null, actual.open)
  assert.equal(current.status, "ready")
  assert.equal(previous.status, "ready")
  const { dpPicks: currentOpenDp, ...currentOpen } = current.open
  const { dpPicks: previousOpenDp, ...previousOpen } = previous.open
  assert.deepEqual(currentOpen, previousOpen)
  assert.equal(new Set(currentOpenDp.map(pick => pick.panel)).size, 20)
  assert.deepEqual(current.close.panelPicks, previous.close.panelPicks)
  assert.deepEqual(current.close.spPicks, previous.close.spPicks)
  // 30db2a5 and afd310c introduced Close fusion and bounded swaps after the original baseline.
  // Pin both ordered DP arrays (including scores) from 75927e3. The original lists are tested above.
  const expectedDp = require("./fixtures/production-dp.json")[market+" "+iso]
  assert.equal(crypto.createHash("sha256").update(JSON.stringify([currentOpenDp,current.close.dpPicks])).digest("hex"),
    expectedDp, "Production DP drift "+market+" "+iso)
  assert.equal(new Set(current.close.dpPicks.map(p=>p.panel)).size,20)
  assert.deepEqual(current.close.dpPicks,current.prediction.additionalPanelPicks.close.dp)
  assert.equal(new Set(improved.adjustedClosePanelPicks.map(pick => pick.panel)).size, 10)
  assert.equal(new Set(current.close.suttas.map(pick => pick.sutta)).size, 10)
  assert(Math.abs(current.close.suttas.reduce((sum, pick) => sum + pick.probabilityPct, 0) - 100) < 1e-8)
  const day = new Date(iso + "T00:00:00Z").getUTCDay()
  if (day < 1 || day > 4) {
    assert.deepEqual(improved, original)
    assert.deepEqual(current.close.suttas, previous.close.suttas)
    assert.deepEqual(currentOpenDp, previousOpenDp)
  }
  revisedV1 += Number(JSON.stringify(improved.adjustedClosePanelPicks.map(pick => pick.panel))
    !== JSON.stringify(original.adjustedClosePanelPicks.map(pick => pick.panel)))
  revisedV2 += Number(current.close.suttas.some((pick, i) => pick.sutta !== previous.close.suttas[i].sutta))
}
assert(revisedV1 > 0 && revisedV2 > 0, "Known-Open rank blends were never applied")

// These hashes came from the exact pre-integration backtest implementation.
for(const fixture of JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/analysis-v1-baseline.json'))).backtests) {
  const history=histories(fixture.date)
  const report=runMarketBacktest(fixture.market,history[fixture.market],history,{
    days:fixture.days, predictor:(market,records,all,date,options)=>analyzeMarket(market,records,all,date,{...options,...baselinePolicy}),
    adjustJodi: analysis=>analysis,
  })
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(report)).digest('hex'),fixture.sha256,'V1 backtest changed')
}
console.log(`Passed: ${fixtures.length} unchanged V1 cases, ${parity} V2 list comparisons (original frozen lists except explicitly approved selective routes), input immutability, future exclusion, Sutta 0, all copy counts, and original backtests.`)
