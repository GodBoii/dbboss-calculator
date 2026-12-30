/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict")
const fs = require("node:fs")
require("../research/dp_panel_v3/ts-loader.cjs")

const db = require("../src/lib/db.ts")
const { DAY_MARKETS, NIGHT_MARKETS, POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { loadAnalysisHistory, MARKET_URLS } = require("../src/lib/analysis-history.ts")
const { isMarketHistoryFresh } = require("../src/lib/market-history-freshness.ts")
const { marketEventMinutes } = require("../src/lib/market-schedule.ts")
const { NIGHT_MARKET_NAMES, HIGH_VOLUME_MARKETS, LIQUIDITY_FLOW_MAP } = require("../src/lib/predictor/market-config.ts")
const { analyzeMarket } = require("../src/lib/predictor.ts")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { predictDpPanels } = require("../src/lib/predictor/dp-panel-model.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
const { NextRequest } = require("next/server")
const { GET: scrape } = require("../src/app/api/scrape/route.ts")
const core = JSON.parse(fs.readFileSync("backtest_reports/2026-10-18/reliability/source.json", "utf8")).markets
const fixture = JSON.parse(fs.readFileSync("scripts/fixtures/supreme-markets.json", "utf8"))
const expectedPool = ["Sridevi", "Time Bazar", "Madhur Day", "Milan Day", "Rajdhani Day", "Kalyan", "Sridevi Night", "Kalyan Night", "Madhur Night", "Milan Night", "Rajdhani Night", "Main Bazar"]

function record(market, iso, openPanel, closePanel, savedAt = 0) {
  const value = new Date(`${iso}T00:00:00Z`)
  const day = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][value.getUTCDay()]
  value.setUTCDate(value.getUTCDate() - (value.getUTCDay() + 6) % 7)
  const dateRangeStart = `${String(value.getUTCDate()).padStart(2,"0")}/${String(value.getUTCMonth()+1).padStart(2,"0")}/${value.getUTCFullYear()}`
  return db.normalizeRecords([{market,dateRangeStart,day,openPanel,closePanel}], market, savedAt)[0]
}

const supreme = Object.fromEntries(Object.entries(fixture.markets).map(([market, rows]) => [market, rows.map(([iso,open,close]) => record(market,iso,open,close))]))

async function main() {
  assert.deepEqual(POOLED_ANALYSIS_MARKETS, expectedPool)
  assert(DAY_MARKETS.includes("Supreme Day"))
  assert(NIGHT_MARKETS.includes("Supreme Night"))
  assert.equal(Object.keys(MARKET_URLS).length,14)
  assert(NIGHT_MARKET_NAMES.has("Supreme Night"))
  for (const name of ["Supreme Day","Supreme Night"]) {
    assert(!HIGH_VOLUME_MARKETS.includes(name))
    assert.equal(LIQUIDITY_FLOW_MAP[name],undefined)
  }
  assert.equal(marketEventMinutes("Supreme Day","open"),935)
  assert.equal(marketEventMinutes("Supreme Day","close"),1055)
  assert.equal(marketEventMinutes("Supreme Night","open"),1245)
  assert.equal(marketEventMinutes("Supreme Night","close"),1365)

  // Verify real model behavior before replacing browser-only storage/network.
  const target = new Date("2026-11-02T12:00:00+05:30")
  const prior = supreme["Supreme Day"].filter(row => db.getRecordISODate(row) < "2026-11-02" && db.getRecordISODate(row) >= historicalCutoffISO("2026-11-02"))
  const all = {...core,"Supreme Day":prior}
  const inputs = JSON.stringify(all)
  const v1 = analyzeMarket("Supreme Day",prior,all,target,{knownOpenPanel:null})
  assert.equal(v1.openPanelPicks.length,10)
  const v2 = buildCombinedAnalysis("Supreme Day",prior,all,target)
  assert.equal(v2.status,"ready")
  const zero = buildCombinedAnalysis("Supreme Day",prior,all,target,0,"000")
  assert.equal(zero.status,"ready")
  assert.equal(zero.knownOpenSutta,0)
  // Compare the same production count. Close routing can request optional Top 5 fields.
  const topFive = panel => buildCombinedAnalysis("Supreme Day",prior,all,target,null,panel,{suttaCount:5})
  assert.deepEqual(topFive("000").open,topFive(null).open)
  for (const side of ["open","close"]) {
    assert.equal(new Set(v2[side].panelPicks.map(p=>p.panel)).size,10)
    assert.equal(v2[side].spPicks.length,30)
    assert.equal(v2[side].dpPicks.length,20)
    assert.equal(v2[side].suttas.length,10)
  }
  const future = record("Supreme Day","2030-01-01","111","222")
  assert.deepEqual(buildCombinedAnalysis("Supreme Day",[...prior,future],all,target),v2)
  assert.deepEqual(analyzeMarket("Supreme Day",[...prior,future],all,target,{knownOpenPanel:null}),v1)
  assert.equal(buildCombinedAnalysis("Supreme Day",prior.slice(-50),all,target).status,"unavailable")
  assert.equal(JSON.stringify(all),inputs)
  const night = "Supreme Night"
  const nightHistory = supreme[night].filter(row => db.getRecordISODate(row) < "2026-11-02")
  const nightInputs = {...core, [night]:nightHistory}
  assert.equal(analyzeMarket(night,nightHistory,nightInputs,target,{knownOpenPanel:null}).openPanelPicks.length,10)
  const nightV2 = buildCombinedAnalysis(night,nightHistory,nightInputs,target)
  assert.equal(nightV2.status,"ready")
  assert.equal(nightV2.open.panelPicks.length,10)
  assert.equal(nightV2.close.panelPicks.length,10)
  const oldTarget = new Date("2026-10-18T12:00:00+05:30")
  const extended = {...core,...supreme}
  assert.deepEqual(predictDpPanels("Sridevi",core.Sridevi,extended,oldTarget),predictDpPanels("Sridevi",core.Sridevi,core,oldTarget),"New histories changed the fitted DP pool")
  assert.deepEqual(analyzeMarket("Sridevi",core.Sridevi,extended,oldTarget),analyzeMarket("Sridevi",core.Sridevi,core,oldTarget))
  // The original fitted pool stays isolated. Later Close DP frequency features use optional charts.
  const combined = histories => buildCombinedAnalysis("Sridevi",core.Sridevi,histories,oldTarget)
  const web = combined(extended), bot = combined(core)
  const fingerprint = value => require("node:crypto").createHash("sha256").update(JSON.stringify(value)).digest("hex")
  assert.equal(fingerprint(web),"c98d99eb7da720d9bd26839343babac96f3cba3b4f79f7ea3d8341516082df9d")
  assert.equal(fingerprint(bot),"6d8aee02b1304baf8dd44e6dcd342eb7e49be68029d198d91dc4cdf4d0815210")
  assert.deepEqual(web.open,bot.open)
  assert.deepEqual(web.prediction.panelShortlist40,bot.prediction.panelShortlist40)
  assert.notDeepEqual(web.close.dpPicks,bot.close.dpPicks)

  // Browser tests exercise real IndexedDB; only unavailable Node boundaries are replaced here.
  const RealDate = Date
  const initial = RealDate.parse("2026-11-03T10:00:00+05:30")
  let instant = initial
  const originals = {fetch:global.fetch,get:db.getMarketHistorySnapshots,save:db.saveHistorySnapshots}
  let cache = {}, requested = [], writes = [], failMarket = null, stale = false
  const ready = Object.fromEntries(expectedPool.map(name => [name,supreme["Supreme Day"].map(row => ({...row,market:name,id:`${name}|${db.getRecordISODate(row)}`,savedAt:instant}))]))
  ready["Supreme Day"] = supreme["Supreme Day"].map(row => ({...row,savedAt:instant}))
  ready[night] = supreme[night].map(row => ({...row,savedAt:instant}))
  try {
    const week = (range, results) => `<tr><td>${range}</td>${results.flatMap(result => result.split("-")).map(value => `<td>${value}</td>`).join("")}</tr>`
    const blank = "***-**-***"
    const html = [
      week("26/10/2026 to 01/11/2026", [...Array(5).fill(blank),"585-83-490","789-45-258"]),
      week("01/11/2026 to 08/11/2026", ["300-32-390",...Array(5).fill(blank),"290-11-669"]),
      week("09/11/2026 to 15/11/2026", [blank,blank,"689-35-140"]),
      week("16/11/2026 to 22/11/2026", [...Array(6).fill(blank),"989-60-334"]),
    ].join("")
    const chartResponse = body => Object.defineProperty(new Response(body), "url", {value:MARKET_URLS[night]})
    global.fetch = async () => chartResponse(html)
    const request = name => new NextRequest(`https://localhost/api/scrape?${new URLSearchParams({market:name,url:MARKET_URLS[name]})}`)
    const repaired = await scrape(request(night))
    assert.equal(repaired.status,200)
    const {panels} = await repaired.json()
    assert.deepEqual(panels.map(row => [db.getRecordISODate(row),`${row.openPanel}-${row.jodi}-${row.closePanel}`]), [
      ["2026-10-31","559-93-490"],["2026-11-01","789-45-258"],["2026-11-02","300-32-390"],
      ["2026-11-08","290-11-669"],["2026-11-11","689-31-146"],["2026-11-22","990-80-334"],
    ])
    assert.equal((await scrape(request("Supreme Day"))).status,502,"Other markets must keep strict panel validation")
    global.fetch = async () => chartResponse(html.replace("585","595"))
    assert.equal((await scrape(request(night))).status,502,"Unknown malformed panels must still fail validation")
    for (const failure of ["reset","http"]) {
      const calls = []
      global.fetch = async (url, options) => {
        calls.push(url)
        if (calls.length === 1) {
          if (failure === "reset") throw new TypeError("fetch failed")
          return new Response(null,{status:503})
        }
        assert.equal(options.redirect,"error")
        return chartResponse(html)
      }
      const source = request(night)
      source.nextUrl.searchParams.set("format","source")
      assert.equal(await (await scrape(source)).text(),html)
      assert.deepEqual(calls,[MARKET_URLS[night],"https://dpbossss.com/panel-chart-record/supreme-night.php"])
      source.nextUrl.searchParams.set("market","Supreme Day")
      assert.equal((await scrape(source)).status,400)
      assert.equal(calls.length,2)
    }
    global.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [instant])) }
      static now() { return instant }
    }
    db.getMarketHistorySnapshots = async names => Object.fromEntries(names.map(name => [name, {
      records: cache[name] ?? [], verifiedAt: cache[name] ? initial : null,
    }]))
    db.saveHistorySnapshots = async histories => {writes.push(histories);return {saved:histories,rejected:{}}}
    global.fetch = async (url, options) => {
      options.signal.throwIfAborted()
      if (url === "https://sattamatkaapi.live/api/results/board") return Response.json({data:[]})
      if (url.startsWith("https://api.cloudsoft.one/")) return Response.json({results:[]})
      const params = new URL(url,"https://test.invalid").searchParams
      assert.equal(params.get("format"),"source")
      const name = params.get("market")
      requested.push(name)
      if (name === failMarket || failMarket === "all") return new Response("Source unavailable",{status:502})
      const panels = stale && name === "Supreme Day" ? ready[name].filter(row => db.getRecordISODate(row) <= "2026-10-30") : ready[name]
      if (name === night) {
        const rows = panels.map(row => {
          const offset = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].indexOf(row.day)
          return week(row.dateRangeStart, [...Array(offset).fill(blank), `${row.openPanel}-${row.jodi}-${row.closePanel}`])
        })
        return new Response(rows.join(""), { headers: { "X-Scraped-At": new Date().toISOString() } })
      }
      return Response.json({panels,scrapedAt:new Date().toISOString()})
    }
    const run = (market,force=false) => loadAnalysisHistory(force,new AbortController().signal,market)
    const reset = async () => {await new Promise(setImmediate);instant=initial;requested=[];writes=[];failMarket=null;cache={};stale=false}
    const mega = () => loadAnalysisHistory(false,new AbortController().signal,undefined,new Date(),"all")
    const batch = await mega()
    assert.deepEqual(Object.keys(batch.histories).sort(),Object.keys(MARKET_URLS).sort())
    assert.equal(new Set(requested).size,14)
    assert.equal(requested.length,14)
    await reset()
    failMarket = night
    assert.deepEqual(Object.keys((await mega()).unavailable),[night])
    await reset()
    const allMarkets = Object.keys(MARKET_URLS).sort()
    const original = await run("Kalyan")
    assert.deepEqual(Object.keys(original.histories).sort(),allMarkets)
    assert.deepEqual([...requested].sort(),allMarkets)
    assert.equal(writes.length,1)
    await reset()
    const added = await run("Supreme Day")
    assert.equal(added.histories["Supreme Day"].length,847)
    assert.equal(requested.length,14)
    assert(requested.includes("Supreme Night"))
    assert.equal(Object.keys(writes[0]).length,14)
    await reset()
    cache=ready
    assert.deepEqual((await run("Supreme Day")).histories,Object.fromEntries(allMarkets.map(name => [name,ready[name]])))
    assert.deepEqual(requested,[])
    assert.deepEqual(writes,[])
    await reset()
    await assert.rejects(run("Unknown"),/Unknown analysis market/)
    assert.equal(requested.length,0)
    assert.equal(writes.length,0)
    assert.deepEqual((await run(night)).histories[night],db.filterRecordsByRecentHistory(ready[night]))
    assert.deepEqual([...requested].sort(),allMarkets)
    assert("Supreme Day" in writes[0])
    await reset()
    failMarket="Supreme Day"
    await assert.rejects(run("Supreme Day"),/Could not refresh Supreme Day/)
    assert.deepEqual(Object.keys(writes[0]).sort(),allMarkets.filter(name=>name!=="Supreme Day"))
    await reset()
    stale=true
    await assert.rejects(run("Supreme Day"),/history is not current.*2026-10-30/)
    assert.deepEqual(Object.keys(writes[0]).sort(),allMarkets.filter(name=>name!=="Supreme Day"))
    await reset()
    failMarket="all";cache=ready
    instant = RealDate.parse("2026-11-03T11:26:00+05:30")
    const saved = await run("Supreme Day")
    assert.match(saved.notice,/Using saved history for Sridevi/)
    assert.deepEqual(requested,["Sridevi"])
    assert.equal(writes.length,0)
    await assert.rejects(run("Supreme Day",true),/Could not refresh/)
    await reset()
    failMarket="all";cache={...ready,"Supreme Day":ready["Supreme Day"].filter(row=>db.getRecordISODate(row)<="2026-10-30")}
    await assert.rejects(run("Supreme Day"),/Could not refresh/)
    assert.equal(writes.length,0)
    const cancelled=new AbortController();cancelled.abort()
    await assert.rejects(loadAnalysisHistory(false,cancelled.signal,"Supreme Day"),{name:"AbortError"})

    // A Sunday is a real draw, and a declared zero Open only satisfies the Open deadline.
    assert(ready["Supreme Day"].some(row=>row.day==="Sunday"))
    const afterOpen=new Date("2026-11-03T15:46:00+05:30")
    const afterClose=new Date("2026-11-03T17:46:00+05:30")
    for (const [market, time] of [["Supreme Day",afterOpen], [night,new Date("2026-11-03T22:00:00+05:30")]]) {
      await reset()
      instant = time.getTime()
      const pending = await run(market)
      assert.match(pending.notice,new RegExp(market+" Open for 2026-11-03 is pending"))
      assert.equal(db.getRecordISODate(pending.histories[market].at(-1)),"2026-11-02")
      assert.equal((await mega()).unavailable[market],undefined)
      cache = ready
      failMarket = market
      await assert.rejects(run(market),/Could not refresh/)
    }
    const rows=ready["Supreme Day"].map(row=>({...row,savedAt:afterOpen.getTime()}))
    assert.equal(isMarketHistoryFresh(rows,"Supreme Day",afterOpen),false)
    const partial=[...rows,record("Supreme Day","2026-11-03","000","",afterOpen.getTime())]
    assert.equal(isMarketHistoryFresh(partial,"Supreme Day",afterOpen),true)
    assert.equal(isMarketHistoryFresh(partial,"Supreme Day",afterClose),false)
  } finally {
    global.Date=RealDate;global.fetch=originals.fetch
    db.getMarketHistorySnapshots=originals.get;db.saveHistorySnapshots=originals.save
  }
  console.log("Supreme integration passed: dated chart corrections, both markets in V1/V2, original pool/model parity, full Top 5 history fetch, stale/cache/failure/abort boundaries and Sunday deadlines.")
}

main().catch(error=>{console.error(error);process.exitCode=1})
