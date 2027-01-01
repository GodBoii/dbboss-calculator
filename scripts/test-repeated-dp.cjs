const test = require("node:test")
const assert = require("node:assert/strict")
const { ticket } = require("./game-ladder.cjs")
const { ALL_PANELS: panels } = require("../src/lib/predictor/panel-utils.ts")
const { DP_BATCHES, top30Dp, repeatedDp } = require("../src/lib/repeated-dp.ts")

test("Open DP order and cutoff match the WhatsApp ticket", () => {
  const dp = panels.filter(p => new Set(p).size === 2).slice(5, 25).reverse()
  const row = { market: "Sridevi", panels, dp, suttas: [0,1,2,3,4,5,6,7,8,9], present: [1,2], absent: [3,4] }
  const expected = ticket(row, "30+30+30").lines.find(line => line.kind === "DP").picks
  assert.deepEqual(top30Dp(dp, panels), expected)
  assert.throws(() => top30Dp(dp, dp), /Incomplete/)
})

test("count distinct markets, omit singles and sort ties by patta", () => {
  assert.deepEqual(repeatedDp({
    A: ["110","110","112","880","990"], B: ["110","112","880","990"],
    C: ["110","990","889"], D: ["990"],
  }), [
    { panel: "990", markets: ["A","B","C","D"] },
    { panel: "110", markets: ["A","B","C"] },
    { panel: "112", markets: ["A","B"] },
    { panel: "880", markets: ["A","B"] },
  ])
  assert.deepEqual(repeatedDp({ A: ["110"], B: ["112"] }), [])
  assert.deepEqual(DP_BATCHES.map(batch => batch.markets.length), [3,3,3,4])
  assert.ok(DP_BATCHES.slice(2).every(batch => batch.markets.includes("Milan Night")))
})

test("replay matches the exact Open date and market, preserving multiple hits and zero digits", () => {
  const { scoreDraws } = require("../src/lib/repeated-dp.ts")
  const draw = (openPanel, openSutta, day = "Thursday") =>
    ({ dateRangeStart: "28/12/2026", day, openPanel, openSutta, closePanel: "550" })
  const histories = {
    A: [draw("990",8,"Wednesday"), draw("550",0)], B: [draw("550",0)],
    C: [draw("990",8)], D: [draw("990",8,"Friday")],
  }
  const rows = repeatedDp({ A: ["550","990"], B: ["550","990"], C: ["550"], D: ["550"] })
  const results = scoreDraws("2026-12-31", Object.keys(histories), histories, rows)
  assert.deepEqual(results, [
    { market: "A", panel: "550", digit: 0, count: 4, hit: true },
    { market: "B", panel: "550", digit: 0, count: 4, hit: true },
    { market: "C", panel: "990", digit: 8, count: 2, hit: false },
    { market: "D", panel: null, digit: null, count: 0, hit: false },
  ])
  assert.equal(scoreDraws("2026-12-31", ["A"], histories, null)[0].panel, "550")
  for (const count of [2, 3]) {
    const markets = Object.keys(histories).slice(0, count)
    const [result] = scoreDraws("2026-12-31", ["A"], histories, [{ panel: "550", markets }])
    assert.ok(result.hit)
    assert.equal(result.count, count)
  }
})

test("live Opens use only valid same-day market results and replace provisional chart hits", () => {
  const { livePanels, scoreDraws } = require("../src/lib/repeated-dp.ts")
  const date = "2026-12-31"
  const markets = ["Milan Night", "Rajdhani Night", "Main Bazar", "Kalyan Night"]
  const row = { market_id: "milan-night", result_date: date, status: "open", open_panel: "550", open_digit: 0 }
  const panels = livePanels({ results: [
    row, { ...row, market_id: "rajdhani-night", status: "closed" },
    { ...row, market_id: "main-bazar", result_date: "2026-12-30" },
    { ...row, market_id: "kalyan-night", open_digit: 4 },
  ] }, date, markets)
  assert.deepEqual(panels, { "Milan Night": "550", "Rajdhani Night": "550" })
  assert.deepEqual(livePanels({ results: [row, row] }, date, markets), {})
  const rows = [{ panel: "550", markets }]
  const charts = { "Milan Night": [{ dateRangeStart: "28/12/2026", day: "Thursday", openPanel: "550" }] }
  const opens = scoreDraws(date, markets, charts, rows, panels)
  assert.deepEqual(opens.map(open => open.hit), [true, true, false, false])
  const correction = livePanels({ results: [{ ...row, status: "corrected", open_panel: "136" }] }, date, markets)
  const [updated] = scoreDraws(date, markets, charts, rows, correction)
  assert.deepEqual(updated, { market: "Milan Night", panel: "136", digit: 0, count: 0, hit: false })
})
test("Close results require a final, valid, dated Close and score only the Close patta", () => {
  const { livePanels, scoreDraws } = require("../src/lib/repeated-dp.ts")
  const date = "2026-12-30"
  const markets = ["Milan Night","Main Bazar"]
  const row = { market_id: "main-bazar", result_date: date, status: "closed",
    open_panel: "136", open_digit: 0, close_panel: "550", close_digit: 0 }
  for (const invalid of [{status:"open"}, {close_digit:9}, {close_panel:null}, {result_date:"2026-12-31"}]) {
    assert.deepEqual(livePanels({results:[{...row,...invalid}]},date,markets,"close"),{})
  }
  const rows = [{panel:"550",markets}]
  const charts = {"Main Bazar":[{dateRangeStart:"28/12/2026",day:"Wednesday",openPanel:"136",closePanel:"550"}]}
  assert.equal(scoreDraws(date,markets,charts,rows)[1].hit,false)
  assert.equal(scoreDraws(date,markets,charts,rows,{},"close")[1].hit,true)
  const corrected = livePanels({results:[{...row,status:"corrected",close_panel:"667",close_digit:9}]},date,markets,"close")
  assert.deepEqual(scoreDraws(date,markets,charts,rows,corrected,"close")[1],
    {market:"Main Bazar",panel:"667",digit:9,count:0,hit:false})
})

test("manual lists keep three-digit identity, accept app copy formats, reject malformed tokens", () => {
  const { parsePatteBlock } = require("../src/lib/manual-patte.ts")
  const { BET_COPY_FORMATS, BET_COPY_TEXT_STYLES, formatBetForCopy } = require("../src/lib/bet-copy-format.ts")
  const expected = { panels: ["000","110","123","100"], invalid: [] }
  const inputs = "000 011 321 001 110"
  for (const { id: format } of BET_COPY_FORMATS) {
    for (const { id: style } of BET_COPY_TEXT_STYLES) {
      assert.deepEqual(parsePatteBlock(formatBetForCopy(inputs,format,style)),expected,format + "/" + style)
      assert.deepEqual(parsePatteBlock(formatBetForCopy(inputs,format,style,2)),expected,format + "/" + style + "/rows")
    }
  }
  assert.deepEqual(parsePatteBlock("  *000 011*\r\n *321,001* "),expected)
  assert.deepEqual(parsePatteBlock("11 1234 12x Open ₹500 42.0 123?456"), {
    panels: [], invalid: ["11","1234","12x","Open","₹500","42.0","123?456"],
  })
  assert.deepEqual(parsePatteBlock(" \r\n "), { panels: [], invalid: [] })
})

test("manual repeats count distinct blocks and sort deterministically without mutating the input", () => {
  const { parsePatteBlock, sortManualRows } = require("../src/lib/manual-patte.ts")
  const blocks = {"Block 1":"011 110 234 123 000 555", "Block 2":"000 110 231 777 555", "Block 3":"123 110"}
  const rows = repeatedDp(Object.fromEntries(Object.entries(blocks).map(([key,s]) => [key,parsePatteBlock(s).panels])))
  assert.deepEqual(rows, [
    { panel:"110", markets:["Block 1","Block 2","Block 3"] },
    { panel:"123", markets:["Block 1","Block 2","Block 3"] },
    { panel:"000", markets:["Block 1","Block 2"] },
    { panel:"555", markets:["Block 1","Block 2"] },
  ])
  const sorted = sort => sortManualRows(rows,sort).map(row=>row.panel)
  assert.deepEqual(sorted("least"), ["000","555","110","123"])
  assert.deepEqual(sorted("patta"), ["000","110","123","555"])
  assert.deepEqual(sorted("most"), ["110","123","000","555"])
  assert.deepEqual(sorted("most"),rows.map(row=>row.panel))
})

const target = "2026-12-25"
function syntheticPool() {
  const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
  const { calculateSutta } = require("../src/lib/predictor/panel-utils.ts")
  return Object.fromEntries(POOLED_ANALYSIS_MARKETS.map((market,m) => [market,
    Array.from({length:212}, (_,i) => {
      const when = new Date(Date.parse(target+"T12:00:00Z")+(i-210)*86400000)
      const iso = when.toISOString().slice(0,10)
      const day = when.toLocaleDateString("en-US",{weekday:"long",timeZone:"UTC"})
      when.setUTCDate(when.getUTCDate() - (when.getUTCDay()+6)%7)
      const dateRangeStart = when.toISOString().slice(0,10).split("-").reverse().join("/")
      const openPanel = panels[(i*7+m)%220], closePanel = panels[(i*13+m)%220]
      const openSutta = calculateSutta(openPanel), closeSutta = calculateSutta(closePanel)
      return {market,id:market+"|"+iso,day,dateRangeStart,dateRangeEnd:iso,openPanel,closePanel,openSutta,closeSutta,
        jodi:String(openSutta)+closeSutta,savedAt:0}
    })]))
}

test("all 12 markets × both sides: exact DP order, bot parity, SP-only independence and Madhur fallback", () => {
  const { scheduledDpBlock, scheduledModel } = require("../src/lib/scheduled-panels.ts")
  const { scheduledPanels } = require("./sutta-top5-live-input.cjs")
  const { analyzeMarket } = require("../src/lib/predictor/analyze.ts")
  const { indiaNoon } = require("../src/lib/india-time.ts")
  const pool = syntheticPool()
  // The date's own and the next day's outcomes must never enter a V1 route.
  const prior = Object.fromEntries(Object.entries(pool).map(([m,rs]) => [m,rs.slice(0,-2)]))
  const nativeRoutes = {open: ["Time Bazar","Rajdhani Night"], close:["Sridevi","Sridevi Night","Kalyan Night","Main Bazar"]}
  const v2 = panels.filter(p=>new Set(p).size===2).slice(16,36).reverse()
  for (const market of Object.keys(pool)) for (const side of ["open","close"]) {
    const open = side === "open" ? null : "123"
    const input = {market,side,date:target,dp:v2,panels,suttas:[0,1,2,3,4,5,6,7,8,9],present:[1,2],absent:[3,4]}
    const native = nativeRoutes[side].includes(market)
    assert.equal(scheduledModel(market,side,"DP"), native ? "V1" : "V2", market+"/"+side)
    const actual = scheduledDpBlock(input,pool,open)
    assert.equal(actual.model,native ? "V1" : "V2")
    const expected = native ? analyzeMarket(market,prior[market],prior,indiaNoon(target),{knownOpenPanel:open})[side+"DpPicks"].map(p=>p.panel)
      : top30Dp(v2,panels)
    assert.deepEqual(actual.picks,expected,market+"/"+side)
    if (!market.startsWith("Madhur")) {
      const ranked = scheduledPanels(input,pool,open)
      assert.deepEqual(actual.picks,ticket(ranked,"30+30+30").lines.find(line=>line.kind==="DP").picks,market+"/"+side+"/ticket")
    }
  }
})

test("worker preserves automatic routing and honors explicit V1 and V2 for one or more markets", t => {
  const posted = []
  const saved = Object.getOwnPropertyDescriptor(globalThis,"self")
  Object.defineProperty(globalThis,"self",{configurable:true,value:{postMessage: msg=>posted.push(msg)}})
  t.after(() => { if (saved) Object.defineProperty(globalThis,"self",saved); else delete globalThis.self })
  require("../src/lib/repeated-dp.worker.ts")
  const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
  const { scheduledPanels } = require("./sutta-top5-live-input.cjs")
  const { indiaNoon } = require("../src/lib/india-time.ts")
  const histories = syntheticPool()
  const { analyzeMarket } = require("../src/lib/predictor/analyze.ts")
  const prior = Object.fromEntries(Object.entries(histories).map(([name, rows]) => [name, rows.slice(0,-2)]))
  const markets = ["Sridevi","Time Bazar"]
  for (const side of ["open","close"]) {
    const opens = side==="close" ? {"Sridevi":"123","Time Bazar":"550"} : {}
    self.onmessage({data:{date:target,markets,side,opens,histories}})
    const actual = posted.at(-1)
    assert.ok(actual.rows,JSON.stringify(actual))
    assert.deepEqual(actual.models,side==="open" ? {"Sridevi":"V2","Time Bazar":"V1"} : {"Sridevi":"V1","Time Bazar":"V2"})
    const lists = {}
    const manual = { V1: {}, V2: {} }
    for (const market of markets) {
      const declared = opens[market]??null
      const combined = buildCombinedAnalysis(market,histories[market].slice(0,-2),histories,indiaNoon(target),null,declared)
      assert.equal(combined.status,"ready")
      const ranked = combined[side]
      const row = {market,side,date:target,dp:ranked.dpPicks.map(p=>p.panel),panels:ranked.rankedPanels.map(p=>p.panel),
        suttas:[0,1,2,3,4,5,6,7,8,9],present:[1,2],absent:[3,4]}
      lists[market] = ticket(scheduledPanels(row,histories,declared),"30+30+30").lines.at(-1).picks
      manual.V2[market] = ticket(row,"30+30+30").lines.at(-1).picks
      manual.V1[market] = analyzeMarket(market,prior[market],prior,indiaNoon(target),
        {knownOpenPanel:declared})[side+"DpPicks"].map(p=>p.panel)
    }
    assert.deepEqual(actual.rows,repeatedDp(lists))
    for (const model of ["V1","V2"]) {
      self.onmessage({data:{date:target,markets,side,opens,histories,model}})
      const loaded = posted.at(-1)
      assert.deepEqual(loaded.lists,manual[model])
      assert.deepEqual(loaded.rows,repeatedDp(manual[model]))
      self.onmessage({data:{date:target,markets:["Sridevi"],side,opens,histories,model}})
      assert.deepEqual(posted.at(-1).lists,{Sridevi:manual[model].Sridevi})
      assert.deepEqual(posted.at(-1).rows,[])
    }
  }
  self.onmessage({data:{date:target,markets,side:"close",opens:{},histories}})
  assert.match(posted.at(-1).error,/Missing Open/)
})

test("manual hits use the exact block identity across models, dates and pasted lists", () => {
  const { scorePanel } = require("../src/lib/repeated-dp.ts")
  const rows = repeatedDp({
    "Sridevi (#1)": ["550", "550", "778", "880"],
    "Sridevi (#2)": ["778", "880"],
    "Madhur Day": ["550", "778", "880"],
    "Block 4": ["880"],
  })
  const check = (name, panel) => {
    const { count, hit } = scorePanel(name, panel, rows)
    return [count, hit]
  }
  assert.deepEqual(check("Sridevi (#1)", "550"), [2, true])
  assert.deepEqual(check("Sridevi (#2)", "550"), [2, false])
  assert.deepEqual(check("Sridevi (#2)", "778"), [3, true])
  assert.deepEqual(check("Madhur Day", "880"), [4, true])
  assert.deepEqual(check("Madhur Day", null), [0, false])
  assert.deepEqual(check("Madhur Day", "136"), [0, false])
})
