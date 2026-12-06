const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
require("../research/dp_panel_v3/ts-loader.cjs")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { calculateSutta, ALL_PANELS } = require("../src/lib/predictor/panel-utils.ts")
const { suttaRanking } = require("../src/lib/sutta-model/top5.ts")

const [input, end, ...selected] = process.argv.slice(2)
assert(input && /^\d{4}-\d{2}-\d{2}$/.test(end ?? ""))
const bytes = readFileSync(input)
const snapshot = JSON.parse((input.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8").replace(/^\uFEFF/, ""))
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const legal = new Set(ALL_PANELS)
const charts = Object.fromEntries(Object.entries(snapshot.charts).map(([market, rows]) => [
  market, rows.filter(([, open, close]) => legal.has(open) && legal.has(close)).map(([iso, openPanel, closePanel]) => {
    const date = new Date(`${iso}T00:00:00Z`)
    const day = date.getUTCDay()
    date.setUTCDate(date.getUTCDate() - (day + 6) % 7)
    const openSutta = calculateSutta(openPanel), closeSutta = calculateSutta(closePanel)
    return { iso, market, id: `${market}|${iso}`, day: weekdays[day],
      dateRangeStart: date.toISOString().slice(0, 10).split("-").reverse().join("/"),
      dateRangeEnd: iso, openPanel, closePanel, openSutta, closeSutta,
      jodi: `${openSutta}${closeSutta}`, savedAt: 0 }
  }),
]))
const start = new Date(Date.parse(`${end}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10)
const picks = (side, count) => suttaRanking(side, count).slice(0, count).map(row => row.sutta)
for (const market of selected.length ? selected : Object.keys(charts)) {
  const own = charts[market]
  assert(own, `Missing ${market} chart`)
  for (const row of own) {
    if (row.iso < start || row.iso > end) continue
    const date = new Date(`${row.iso}T12:00:00+05:30`)
    const prior = own.filter(item => item.iso < row.iso)
    const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name,
      charts[name].filter(item => item.iso < row.iso)]))
    const make = (panel, suttaCount) => {
      const forecast = buildCombinedAnalysis(market, prior, pool, date, null, panel, { suttaCount })
      assert.equal(forecast.status, "ready", `${market} ${row.iso}: ${forecast.reason}`)
      assert.equal(forecast.targetDate, row.iso)
      return forecast
    }
    const pre = make(null, 5), after = make(row.openPanel, 5)
    for (const side of [pre.open, pre.close, after.close]) {
      assert.equal(new Set(side.topFiveSuttas.map(pick => pick.sutta)).size, 10)
      assert.deepEqual(suttaRanking(side, 6), side.suttas)
    }
    const old = [pre.open, pre.close, after.close].map(side => side.suttas.slice(0, 5).map(pick => pick.sutta))
    const current = [pre.open, pre.close, after.close].map(side => picks(side, 5))
    assert.deepEqual(picks(pre.open, 5), picks(after.open, 5))
    if (row === own.find(draw => draw.iso >= start)) {
      const withoutChallenger = make(null, 6)
      const unchanged = ({ topFiveSuttas, ...side }) => side
      assert.deepEqual({ ...pre, open: unchanged(pre.open), close: unchanged(pre.close) }, withoutChallenger)
      const digitOnly = buildCombinedAnalysis(market, prior, pool, date, 0, null, { suttaCount: 5 })
      assert.equal(digitOnly.status, "ready")
      assert.deepEqual(picks(digitOnly.close, 5), digitOnly.close.suttas.slice(0, 5).map(pick => pick.sutta))
    }
    console.log(JSON.stringify({ market, date: row.iso, old, current, actual: [row.openSutta, row.closeSutta] }))
  }
}
