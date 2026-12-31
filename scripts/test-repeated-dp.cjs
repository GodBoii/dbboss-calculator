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
