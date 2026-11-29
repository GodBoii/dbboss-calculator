const assert = require("node:assert/strict")
const fs = require("node:fs")
const crypto = require("node:crypto")
const path = require("node:path")
const { gunzipSync } = require("node:zlib")
if (!require.extensions[".ts"]) require("../research/dp_panel_v3/ts-loader.cjs")
const { analyzeMarket } = require("../src/lib/predictor/analyze.ts")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { ALL_PANELS, calculateSutta } = require("../src/lib/predictor/panel-utils.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")

const snapshot = path.join(__dirname, "../backtest_reports/2026-11-29/weekday-panel-source.csv.gz")
const [source = snapshot, start = "2026-07-06", end = "2026-11-26", shard = "0", shards = "1"] = process.argv.slice(2)
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const legal = new Set(ALL_PANELS)
const file = fs.readFileSync(source)
const bytes = source.endsWith(".gz") ? gunzipSync(file) : file
const lines = bytes.toString("utf8").trim().split(/\r?\n/)
assert.equal(lines.shift(), "date,market,open,close")
const byMarket = new Map()
for (const line of lines) {
  const [iso, market, openPanel, closePanel] = line.split(",")
  assert.match(iso, /^\d{4}-\d{2}-\d{2}$/)
  assert(legal.has(openPanel) && legal.has(closePanel), line)
  const date = new Date(`${iso}T00:00:00Z`)
  assert.equal(date.toISOString().slice(0, 10), iso)
  const day = weekdays[date.getUTCDay()]
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
  const dateRangeStart = date.toISOString().slice(0, 10).split("-").reverse().join("/")
  const openSutta = calculateSutta(openPanel)
  const closeSutta = calculateSutta(closePanel)
  const row = { id: `${market}|${iso}`, market, day, dateRangeStart, dateRangeEnd: iso,
    openPanel, closePanel, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}`, savedAt: 0 }
  if (!byMarket.has(market)) byMarket.set(market, new Map())
  const history = byMarket.get(market)
  if (history.has(iso)) assert.deepEqual(history.get(iso), row)
  history.set(iso, row)
}
const charts = Object.fromEntries([...byMarket].map(([market, rows]) =>
  [market, [...rows.values()].sort((a, b) => a.dateRangeEnd.localeCompare(b.dateRangeEnd))]))
const baseline = { panelPolicy: "baseline" }
const hasPick = (list, actual) => Number(list.some(pick => pick.panel === actual))
const sp30 = (picks) => picks.filter(pick => pick.kind === "SP" && !pick.isTriple).slice(0, 30)
function score(actual, lists) {
  const kind = new Set(actual).size
  return [kind, hasPick(lists[0], actual), kind === 3 ? hasPick(lists[1], actual) : null,
    kind === 2 ? hasPick(lists[2], actual) : null]
}
function scoreV1(prediction, side, actual, useBaseline) {
  return score(actual, [prediction[side + "PanelPicks"],
    useBaseline ? sp30(prediction.panelRankings[side]) : prediction.spPanelPicks[side],
    prediction[side + "DpPicks"]])
}
function scoreV2(result, side, actual) {
  assert.equal(result.status, "ready", result.reason)
  const { panelPicks, spPicks, dpPicks } = result[side]
  return score(actual, [panelPicks, spPicks, dpPicks])
}
console.log(JSON.stringify({ sha256: crypto.createHash("sha256").update(bytes).digest("hex"), start, end }))
for (const [index, [market, history]] of Object.entries(charts).entries()) {
  if (index % Number(shards) !== Number(shard)) continue
  for (const row of history) {
    const iso = row.dateRangeEnd
    if (iso < start || iso > end || !weekdays.slice(1, 5).includes(row.day)) continue
    const cutoff = historicalCutoffISO(iso)
    const past = (rows) => rows.filter(draw => draw.dateRangeEnd >= cutoff && draw.dateRangeEnd < iso)
    const own = past(history)
    if (own.length < 180) continue
    const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, past(charts[name] ?? [])]))
    const date = new Date(`${iso}T12:00:00+05:30`)
    const v1Old = analyzeMarket(market, own, pool, date, { ...baseline, knownOpenPanel: null, includeFullPanelRankings: true })
    const v1New = analyzeMarket(market, own, pool, date, { knownOpenPanel: null })
    const v1KnownOld = analyzeMarket(market, own, pool, date, {
      ...baseline, knownOpenPanel: row.openPanel, includeFullPanelRankings: true,
    })
    const v1KnownNew = analyzeMarket(market, own, pool, date, { knownOpenPanel: row.openPanel })
    const v2Old = buildCombinedAnalysis(market, own, pool, date, null, null, baseline)
    const v2New = buildCombinedAnalysis(market, own, pool, date)
    const v2Known = buildCombinedAnalysis(market, own, pool, date, null, row.openPanel)
    const v2KnownOld = buildCombinedAnalysis(market, own, pool, date, null, row.openPanel, baseline)
    console.log(JSON.stringify({ market, iso,
      v1Open: [scoreV1(v1Old, "open", row.openPanel, true), scoreV1(v1New, "open", row.openPanel, false)],
      v1ClosePre: [scoreV1(v1Old, "close", row.closePanel, true), scoreV1(v1New, "close", row.closePanel, false)],
      v1CloseKnown: [scoreV1(v1KnownOld, "close", row.closePanel, true), scoreV1(v1KnownNew, "close", row.closePanel, false)],
      v2Open: [scoreV2(v2Old, "open", row.openPanel), scoreV2(v2New, "open", row.openPanel)],
      v2ClosePre: [scoreV2(v2Old, "close", row.closePanel), scoreV2(v2New, "close", row.closePanel)],
      v2CloseKnown: [scoreV2(v2KnownOld, "close", row.closePanel), scoreV2(v2Known, "close", row.closePanel)],
    }))
  }
}
