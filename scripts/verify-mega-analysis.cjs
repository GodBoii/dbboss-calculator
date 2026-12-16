const assert = require("node:assert/strict")
require("../research/dp_panel_v3/ts-loader.cjs")
const { markets } = require("../backtest_reports/2026-10-18/reliability/source.json")
const { analyzeMegaMarket, forecastDraw, scorePick, winner } = require("../src/lib/mega-analysis.ts")
const { historyBeforeDraw } = require("../src/lib/analysis-draw.ts")
const { getRecordISODate } = require("../src/lib/db.ts")

assert.equal(winner({ v1: 1, v2: 0, total: 2 }), "V1")
assert.equal(winner({ v1: 0, v2: 1, total: 2 }), "V2")
assert.equal(winner({ v1: 1, v2: 1, total: 2 }), "V2")
assert.equal(winner({ v1: 0, v2: 0, total: 0 }), null)
assert.equal(scorePick("Sutta", ["0"], "127"), true)
assert.equal(scorePick("Panels", ["127"], "136"), false)
assert.equal(scorePick("Come", ["1", "2"], "112"), true)
assert.equal(scorePick("Come", ["1", "2"], "113"), false)
assert.equal(scorePick("Avoid", ["0", "2"], "113"), true)
assert.equal(scorePick("Avoid", ["0", "2"], "110"), false)
assert.equal(scorePick("Jodi", ["01"], "01"), true)
assert.equal(scorePick("DP", ["112"], "123"), null)
assert.equal(scorePick("Type", ["SP"], "111"), null)

const market = "Sridevi"
const now = new Date("2026-10-17T12:00:00+05:30")
const target = "2026-10-17"
const start = "2026-09-19"
const dates = [start, "2026-10-16"]
const before = historyBeforeDraw(markets, target)
const rows = before[market].filter(row => getRecordISODate(row) < start || dates.includes(getRecordISODate(row)))
const partial = { ...markets[market].at(-1), openPanel: "127", openSutta: 0, closePanel: "", closeSutta: -1, jodi: "" }
const histories = { ...before, [market]: [...rows, partial] }
const progress = []
const report = analyzeMegaMarket(market, histories, now, (done, total) => progress.push([done, total]))
assert.equal(report.target, target)
assert.equal(report.start, start)
assert.equal(report.declared, "127")
assert.deepEqual(progress, [[0, 2], [1, 2], [2, 2]])
const sizes = { Sutta: 5, Panels: 10, SP: 30, DP: 20, Type: 1, Come: 2, Avoid: 2, Jodi: 25, Shortlist: 40 }
assert.deepEqual(new Set(report.results.map(row => row.metric)), new Set(Object.keys(sizes)))
for (const result of report.results) {
  if (result.score.total === 0) {
    assert.deepEqual(result.picks, [])
    continue
  }
  assert.equal(result.picks.length, sizes[result.metric], result.metric)
  assert.equal(new Set(result.picks).size, result.picks.length)
  assert.equal(result.version, winner(result.score))
}
const replays = rows.slice(-2).map(row => {
  const date = getRecordISODate(row)
  return { row, forecast: forecastDraw(market, historyBeforeDraw(histories, date), date, row.openPanel) }
})
for (const phase of ["Open", "Close", "Jodi Close"]) {
  const sutta = report.results.find(row => row.phase === phase && row.metric === "Sutta")
  assert.equal(sutta.score.total, 2)
  for (const version of ["v1", "v2"]) {
    let hits = 0
    for (const { row, forecast } of replays) {
      const pick = forecast.find(p => p.metric === "Sutta" && p.phase === phase)
      if (pick[version].includes(String(phase === "Open" ? row.openSutta : row.closeSutta))) hits++
    }
    assert.equal(sutta.score[version], hits)
  }
}
assert.throws(() => analyzeMegaMarket(market, { ...before, [market]: rows.slice(-30) }, now, () => {}), /180/)
console.log("Mega Analysis passed scoring, date boundaries, partial Open, list sizes and paired replays.")
