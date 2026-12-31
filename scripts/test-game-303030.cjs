const test = require("node:test")
const assert = require("node:assert/strict")
const { slots, prepare, next, due } = require("./game-303030.cjs")
const { ALL_PANELS: panels } = require("../src/lib/predictor/panel-utils.ts")

const date = "2026-12-25"
const day = slots(date)
const sp = panels.filter(p => new Set(p).size === 3)
const doubles = panels.filter(p => new Set(p).size === 2)
const dp = doubles.slice(5,25).reverse()
const row = { ...day[0], panels, suttas: [0,1,2,3,4,5,6,7,8,9], present: [1,2], absent: [0,4], dp }
const start = { date, last: 0, multiplier: 1, net: 0, pending: null }

test("worker ignores redirect locations and validates the trusted chart fallback", async t => {
  const { readChart } = require("./sutta-top5-live-input.cjs")
  const { ANALYSIS_MARKET_URLS } = require("../src/lib/analysis-markets.ts")
  const previous = process.env.V2_TEST_GROUP
  t.after(() => {
    if (previous === undefined) delete process.env.V2_TEST_GROUP
    else process.env.V2_TEST_GROUP = previous
  })
  process.env.V2_TEST_GROUP = "test"
  const requests = []
  const market = "Time Bazar"
  const chart = { market, scrapedAt: new Date().toISOString(), panels: [
    { market, dateRangeStart: "21/12/2026", day: "Monday", openPanel: "123", closePanel: "456" },
  ] }
  const read = () => readChart(market, ANALYSIS_MARKET_URLS[market])
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (new URL(url).hostname === "api.cloudsoft.one") return new Response(null, { status: 503 })
    requests.push([String(url), options.redirect])
    if (new URL(url).hostname === "dbboss-calculator.vercel.app") return Response.json(chart)
    return Response.redirect("https://example.org/", 301)
  })
  assert.equal((await read()).records[0].closePanel, "456")
  const query = new URLSearchParams({ market, url: "https://dpbossss.boston/panel-chart-record/time-bazar.php" })
  assert.deepEqual(requests, [
    ["https://dpbossss.com/panel-chart-record/time-bazar.php", "manual"],
    ["https://dbboss-calculator.vercel.app/api/scrape?" + query, "error"],
  ])
  chart.panels[0].market = "Kalyan"
  await assert.rejects(read(), /chart HTTP 301, chart fallback: Invalid market/)
  chart.panels[0].market = market
  chart.scrapedAt = new Date(0).toISOString()
  await assert.rejects(read(), /invalid or stale chart/)
})

test("three Game blocks, distinct DP fill, exact ranks and stake at all four levels", () => {
  for (const factor of [1,2,4,8]) {
    const { text, bet } = prepare(row, factor)
    assert.equal(bet.total, 600 * factor)
    assert.deepEqual(bet.lines.map(l => l.picks), [sp.slice(0,30), sp.slice(30,60),
      [...dp,...doubles.slice(0,5),...doubles.slice(25,30)]])
    const blocks = text.split("\n\n")
    assert.equal(blocks.length, 5)
    assert.equal(blocks[0], "Sridevi Open\n2026-12-25")
    assert.equal(blocks[4], "Total - ₹" + 600 * factor)
    bet.lines.forEach((line,i) => {
      assert.deepEqual(blocks[i+1].match(/\d{3}/g).sort(), [...line.picks].sort())
      assert.deepEqual(blocks[i+1].split("\n").map(r => r.match(/\d{3}/g).length), [4,4,4,4,4,4,4,2])
      assert(blocks[i+1].endsWith(" - ₹" + [10,5,5][i]*factor + " se 30 pana"))
    })
  }
  for (const invalid of [0,3,16]) assert.throws(() => prepare(row, invalid))
  assert.throws(() => prepare({ ...row, market: "Supreme Day" }, 1))
})

test("Game shuffle changes display order without changing the ranked ticket", t => {
  t.mock.method(Math, "random", () => 0)
  const { text, bet } = prepare(row, 1)
  assert.notDeepEqual(text.split("\n\n")[1].match(/\d{3}/g), bet.lines[0].picks)
  assert.deepEqual(bet.lines[0].picks, sp.slice(0,30))
})

test("Game publication times, including midnight, pending and overlap", () => {
  assert.equal(day.length, 20)
  const ist = ms => new Date(ms+330*60000).toISOString().slice(11,16)
  assert.deepEqual(day.map(s => ist(s.sendAt)), [
    "11:15","12:15","12:45","13:45","14:45","14:55","15:25","16:45","16:55","17:25",
    "18:55","19:55","20:45","21:15","21:20","21:40","22:45","23:20","23:25","23:50"])
  for (const s of day) {
    assert.equal(s.result - s.sendAt, 1200000)
    assert.equal(due(start, s.sendAt-1), undefined)
    assert.deepEqual(due(start, s.sendAt), s)
    assert.equal(due(start, s.sendAt+60000), undefined)
    assert.equal(due({ ...start, pending: {} }, s.sendAt), undefined)
  }
  assert.equal(ist(day.at(-1).result), "00:10")
  assert.equal(due({ ...start, last: day[4].result }, day[5].sendAt), undefined)
})

test("reset even on a partial recovery, or stop for the day after four misses", () => {
  const lost = next({ ...start, pending: prepare(row, 1) }, "000")
  assert.equal(lost.net, -540)
  assert.equal(lost.multiplier, 2)
  const pending = prepare({ ...row, ...day[1] }, lost.multiplier)
  const recovered = next({ ...lost, pending }, sp[30])
  assert.equal(recovered.net, -120)
  assert.equal(recovered.multiplier, 1)
  const twice = next({ ...lost, pending }, "000")
  assert.equal(twice.net, -1620)
  assert.equal(twice.multiplier, 4)
  const third = prepare({ ...row, ...day[2] }, twice.multiplier)
  assert.equal(next({ ...twice, pending: third }, sp[0]).multiplier, 1)
  const thrice = next({ ...twice, pending: third }, "000")
  assert.equal(thrice.multiplier, 8)
  const fourth = prepare({ ...row, ...day[3] }, thrice.multiplier)
  const hit = next({ ...thrice, pending: fourth }, sp[30])
  assert.equal(hit.multiplier, 1)
  assert.equal(hit.stopped, false)
  assert.equal(hit.net, -2100)
  const stopped = next({ ...thrice, pending: fourth }, "000")
  assert.equal(stopped.net, -8100)
  assert.equal(stopped.stopped, true)
  assert.equal(due(stopped, day[4].sendAt), undefined)
  assert.throws(() => next({ ...lost, pending }, null))
})

test("scheduled Top 30 routing preserves the other block and excludes same-day history", () => {
  const { scheduledPanels } = require("./sutta-top5-live-input.cjs")
  const { analyzeMarket } = require("../src/lib/predictor/analyze.ts")
  const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
  const { calculateSutta } = require("../src/lib/predictor/panel-utils.ts")
  const time = new Date(date + "T12:00:00+05:30")
  const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map((market, m) => [market,
    Array.from({length:211}, (_, i) => {
      const day = new Date(+time - (210-i)*86400000)
      const iso = day.toISOString().slice(0,10)
      const weekday = day.toLocaleDateString("en-US",{weekday:"long",timeZone:"UTC"})
      day.setUTCDate(day.getUTCDate() - (day.getUTCDay()+6)%7)
      const openPanel = panels[(i*7+m)%220], closePanel = panels[(i*13+m)%220]
      const openSutta = calculateSutta(openPanel), closeSutta = calculateSutta(closePanel)
      return {market,day:weekday,dateRangeStart:day.toISOString().slice(0,10).split("-").reverse().join("/"),
        dateRangeEnd:iso,openPanel,closePanel,openSutta,closeSutta,jodi:String(openSutta)+closeSutta}
    })]))
  const prior = Object.fromEntries(Object.entries(pool).map(([m,records]) => [m,records.slice(0,-1)]))
  for (const [market,side,useSp,useDp] of [
    ["Sridevi","close",true,true], ["Time Bazar","open",false,true],
    ["Kalyan","open",true,false], ["Milan Day","close",false,false],
  ]) {
    const knownOpenPanel = side === "open" ? null : "123"
    const input = {...row, market, side}
    const original = prepare(input,1).bet.lines
    const routed = scheduledPanels(input,pool,knownOpenPanel)
    const lines = prepare(routed,1).bet.lines
    const v1 = analyzeMarket(market,prior[market],prior,time,{knownOpenPanel})
    const first = useSp ? v1.spPanelPicks[side].map(p=>p.panel) : original[0].picks
    assert.deepEqual(lines[0].picks,first)
    assert.deepEqual(lines[1].picks,sp.filter(p=>!first.includes(p)).slice(0,30))
    assert.deepEqual(lines[2].picks,useDp ? v1[side+"DpPicks"].map(p=>p.panel) : original[2].picks)
  }
})
