const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
require("../research/dp_panel_v3/ts-loader.cjs")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { buildOpenSuttaRanking, buildCloseSuttaRanking } = require("../src/lib/sutta-model/production.ts")
const { ALL_PANELS, calculateSutta } = require("../src/lib/predictor/panel-utils.ts")
const { getRecordISODate, normalizeRecords } = require("../src/lib/db.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")

const [source, start, end, ...args] = process.argv.slice(2)
const includeOpenDigit = args.includes("--open-digit")
const games = args.includes("--games")
const markets = args.filter(arg => !["--open-digit", "--games"].includes(arg))
assert(source && start && end && start <= end,
  "Usage: node scripts/replay-sutta-top5.cjs SOURCE.(csv|json).gz START END [--open-digit] [MARKET ...]")
const legal = new Set(ALL_PANELS)
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const payload = gunzipSync(readFileSync(source)).toString("utf8")
function sourceRows() {
  if (source.endsWith(".json.gz")) {
    const snapshot = JSON.parse(payload)
    if (snapshot.charts) {
      return Object.entries(snapshot.charts).flatMap(([market, rows]) => rows
        .filter(([, open, close]) => open && close)
        .map(([iso, open, close]) => [iso, market, open, close]))
    }
    return Object.entries(snapshot.markets).flatMap(([market, rows]) =>
      normalizeRecords(rows, market, Date.parse(snapshot.fetchedAt))
        .filter(row => row.openPanel && row.closePanel)
        .map(row => [getRecordISODate(row), market, row.openPanel, row.closePanel]))
  }
  assert(source.endsWith(".csv.gz"), "Expected a gzipped chart CSV or JSON snapshot")
  const lines = payload.trim().split(/\r?\n/)
  assert.equal(lines.shift(), "date,market,open,close")
  return lines.map(line => line.split(","))
}
const charts = new Map()
for (const [iso, market, openPanel, closePanel] of sourceRows()) {
  assert(market && legal.has(openPanel) && legal.has(closePanel), `${market} ${iso}: invalid panels`)
  const date = new Date(`${iso}T00:00:00Z`)
  assert.equal(date.toISOString().slice(0, 10), iso)
  const weekday = date.getUTCDay()
  date.setUTCDate(date.getUTCDate() - (weekday + 6) % 7)
  const openSutta = calculateSutta(openPanel)
  const closeSutta = calculateSutta(closePanel)
  const row = {
    id: `${market}|${iso}`, market, day: weekdays[weekday],
    dateRangeStart: date.toISOString().slice(0, 10).split("-").reverse().join("/"),
    dateRangeEnd: iso, openPanel, closePanel, openSutta, closeSutta,
    jodi: `${openSutta}${closeSutta}`, savedAt: 0,
  }
  if (!charts.has(market)) charts.set(market, new Map())
  const history = charts.get(market)
  if (history.has(iso)) assert.deepEqual(history.get(iso), row)
  history.set(iso, row)
}
for (const market of markets) assert(charts.has(market), `Unknown market: ${market}`)
const sorted = new Map([...charts].map(([name, rows]) => [name, [...rows.keys()].sort()]))

function scores(picks) {
  assert.equal(picks.length, 10)
  assert.equal(new Set(picks.map(pick => pick.sutta)).size, 10)
  assert(picks.every((pick, i) => pick.rank === i + 1 && pick.sutta >= 0 && pick.sutta <= 9))
  return picks.map(({ sutta, probabilityPct }) => [sutta, probabilityPct / 100])
}

for (const [market, chart] of charts) {
  if (markets.length && !markets.includes(market)) continue
  for (const iso of sorted.get(market)) {
    if (iso < start || iso > end) continue
    const cutoff = historicalCutoffISO(iso)
    const history = name => sorted.get(name)?.filter(date => date >= cutoff && date < iso)
      .map(date => charts.get(name).get(date)) ?? []
    const own = history(market)
    if (own.length < 180) continue
    const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, history(name)]))
    pool[market] = own
    const actual = chart.get(iso)
    const date = new Date(`${iso}T12:00:00+05:30`)
    const before = buildCombinedAnalysis(market, own, pool, date)
    const after = buildCombinedAnalysis(market, own, pool, date, null, actual.openPanel)
    for (const forecast of [before, after]) {
      assert.equal(forecast.status, "ready", `${market} ${iso} ${forecast.reason ?? ""}`)
      assert.equal(forecast.targetDate, iso)
    }
    assert.deepEqual(before.open.suttas, after.open.suttas)
    let closeWithOpenDigit
    if (includeOpenDigit) {
      const digit = buildCombinedAnalysis(market, own, pool, date, actual.openSutta)
      assert.equal(digit.status, "ready", digit.reason)
      assert.equal(digit.targetDate, iso)
      assert.equal(digit.knownOpenSutta, actual.openSutta)
      assert.equal(digit.prediction.declaredOpenPanel, null)
      assert.deepEqual(digit.open.suttas, before.open.suttas)
      closeWithOpenDigit = scores(digit.close.suttas)
    }
    if (games) {
      for (const [side, forecast] of [["open", before.open], ["close", after.close]]) {
        console.log(JSON.stringify({
          market, date: iso, side, actual: actual[side + "Panel"],
          suttas: forecast.suttas.map(p => p.sutta), present: forecast.presentDigits,
          absent: forecast.absentDigits, dp: forecast.dpPicks.map(p => p.panel), panels: forecast.rankedPanels.map(p => p.panel),
        }))
      }
      continue
    }
    console.log(JSON.stringify({
      market, date: iso, actual: [actual.openSutta, actual.closeSutta],
      v2: [scores(before.open.suttas), scores(before.close.suttas), scores(after.close.suttas)],
      native: [scores(buildOpenSuttaRanking([], {}, own, market, date)),
        scores(buildCloseSuttaRanking([], {}, own, market, null, {}, date))],
      closeWithOpenDigit,
    }))
  }
}
