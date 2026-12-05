const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { readFileSync } = require("node:fs")
const { gunzipSync } = require("node:zlib")
require("../research/dp_panel_v3/ts-loader.cjs")

const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { getRecordISODate, normalizeRecords } = require("../src/lib/db.ts")
const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
const { ALL_PANELS, calculateSutta } = require("../src/lib/predictor/panel-utils.ts")
const { forecastLists } = require("./forward-panel-top40.cjs")
const { allocate, panelExperts } = require("./panel-top40-experts.cjs")
const { weekdayWithinSutta } = require("./panel-top40-within-sutta.cjs")

const replayArgs = process.argv.slice(2)
const exportMass = replayArgs.includes("--probabilities")
const [start = "2026-07-01", end = "2026-12-01", shardArg = "0", shardsArg = "1", liveSnapshot] = replayArgs.filter(arg => arg !== "--probabilities")
const [shard, shards] = [shardArg, shardsArg].map(Number)
assert(Number.isInteger(shard) && Number.isInteger(shards) && shard >= 0 && shard < shards)
assert(/^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end)
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const legal = new Set(ALL_PANELS)
const panelIndex = new Map(ALL_PANELS.map((panel, index) => [panel, index]))
const kind = panel => new Set(panel).size
const sources = liveSnapshot ? [liveSnapshot] : [
  "backtest_reports/2026-11-29/weekday-panel-source.csv.gz",
  "backtest_reports/2026-12-02/market-sync-source.json.gz",
]
const sourceBytes = sources.map(source => source.endsWith(".gz") ? gunzipSync(readFileSync(source)) : readFileSync(source))
const history = new Map()

function add(market, date, openPanel, closePanel) {
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/)
  const target = new Date(`${date}T00:00:00Z`)
  assert.equal(target.toISOString().slice(0, 10), date)
  assert(legal.has(openPanel) && legal.has(closePanel), `${market}/${date}`)
  if (!history.has(market)) history.set(market, new Map())
  const rows = history.get(market)
  const existing = rows.get(date)
  if (existing) {
    assert.deepEqual([openPanel, closePanel], [existing.openPanel, existing.closePanel], `${market}/${date}`)
    return
  }
  const day = dayNames[target.getUTCDay()]
  target.setUTCDate(target.getUTCDate() - (target.getUTCDay() + 6) % 7)
  const openSutta = calculateSutta(openPanel)
  const closeSutta = calculateSutta(closePanel)
  rows.set(date, { id: `${market}|${date}`, market, day, dateRangeEnd: date,
    dateRangeStart: target.toISOString().slice(0, 10).split("-").reverse().join("/"),
    openPanel, closePanel, openSutta, closeSutta, jodi: `${openSutta}${closeSutta}`, savedAt: 0 })
}

if (liveSnapshot) {
  const snapshot = JSON.parse(sourceBytes[0])
  const captureDate = new Date(Date.parse(snapshot.capturedAt) + 330 * 60_000).toISOString().slice(0, 10)
  assert(end < captureDate, "Score only completed chart days before live capture")
  for (const [market, rows] of Object.entries(snapshot.charts)) {
    for (const [date, open, close] of rows) {
      if (date <= end && open && close) add(market, date, open, close)
    }
  }
} else {
  const [header, ...lines] = sourceBytes[0].toString("utf8").trim().split(/\r?\n/)
  assert.equal(header, "date,market,open,close")
  for (const line of lines) {
    const [date, market, open, close] = line.split(",")
    add(market, date, open, close)
  }
  const recent = JSON.parse(sourceBytes[1])
  for (const [market, records] of Object.entries(recent.markets)) {
    for (const row of normalizeRecords(records, market, Date.parse(recent.fetchedAt))) {
      const date = getRecordISODate(row)
      if (date && date >= recent.start && date <= recent.end && legal.has(row.openPanel) && legal.has(row.closePanel)) {
        add(market, date, row.openPanel, row.closePanel)
      }
    }
  }
}

const charts = Object.fromEntries([...history].sort(([a], [b]) => a.localeCompare(b)).map(([market, rows]) =>
  [market, [...rows.values()].sort((a, b) => a.dateRangeEnd.localeCompare(b.dateRangeEnd))]))

function encode(result, side, actual, pool, before) {
  const forecast = result[side]
  const full = forecast.rankedPanels.map(pick => pick.panel)
  const merged = result.prediction.combinedPanelShortlist[side]
  const fitted = side === "close" ? result.prediction.fittedCloseShortlist : undefined
  for (const [list, limit] of [[merged, 60], [full, 220], ...(fitted ? [[fitted, 60]] : [])]) {
    assert.equal(list.length, limit)
    assert.equal(new Set(list).size, limit)
    assert(list.every(panel => legal.has(panel)))
  }
  assert.deepEqual(allocate(forecast, 30, 20), merged)
  const lists = { merged60: merged, prefix40: merged.slice(0, 40), ...panelExperts(result, side, actual.market, pool) }
  if (fitted) {
    lists.fitted60 = fitted
    lists.fitted40 = fitted.slice(0, 40)
  }
  const expected = side === "close" && result.knownOpenSutta === null
    ? (lists.fitted40 ?? lists.full40) : lists.sp30
  assert.deepEqual(result.prediction.panelShortlist40[side], expected)
  const channel = side === "open" ? "open" : before ? "close_known" : "close_pre"
  Object.assign(lists, forecastLists(channel, { production40: expected, legacy60: merged, fitted60: fitted,
    full40: lists.full40, before40: before?.prediction.panelShortlist40.close, experts: lists,
    weekdaySutta40: side === "open" ? weekdayWithinSutta(result, actual.market, charts, lists) : undefined,
    openPanel: before ? actual.openPanel : null }))

  const panelField = side === "open" ? "openPanel" : "closePanel"
  const actualPanel = actual[panelField]
  const hits = Object.fromEntries(Object.entries(lists).map(([name, list]) => {
    assert.equal(list.length, name.endsWith("60") ? 60 : 40)
    assert.equal(new Set(list).size, list.length)
    return [name, Number(list.includes(actualPanel))]
  }))
  if (exportMass) {
    assert.equal(forecast.panelProbabilities?.length, ALL_PANELS.length)
    assert(forecast.panelProbabilities.every(value => Number.isFinite(value) && value > 0))
    assert(Math.abs(forecast.panelProbabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12)
  }
  const additional = result.prediction.additionalPanelPicks?.[side]
  const specialistCopies = exportMass && additional ? {
    sp: additional.sp.map(pick => panelIndex.get(pick.panel)), dp: additional.dp.map(pick => panelIndex.get(pick.panel)),
  } : undefined
  return { hits, kind: kind(actualPanel), probabilities: forecast.panelProbabilities, specialistCopies, experts: Object.fromEntries(Object.entries(lists)
    .filter(([name]) => !name.endsWith("60")).map(([name, list]) => [name, list.map(panel => panelIndex.get(panel))])) }
}

console.log(JSON.stringify({ sources: sources.map((name, i) => [name, createHash("sha256").update(sourceBytes[i]).digest("hex")]), start, end, shard, shards }))
for (const [index, [market, rows]] of Object.entries(charts).entries()) {
  if (index % shards !== shard) continue
  for (const row of rows) {
    const date = row.dateRangeEnd
    if (date < start || date > end) continue
    const cutoff = historicalCutoffISO(date)
    const pool = Object.fromEntries([...new Set([...POOLED_ANALYSIS_MARKETS, market])].map(name => [
      name, (charts[name] ?? []).filter(record => record.dateRangeEnd >= cutoff && record.dateRangeEnd < date),
    ]))
    if (pool[market].length < 180) continue
    assert(Object.values(pool).every(records => records.every(record => record.dateRangeEnd < date)))
    const dateTime = new Date(`${date}T12:00:00+05:30`)
    const options = { includeLegacyPanelShortlists: true, includePanelProbabilities: exportMass }
    const pre = buildCombinedAnalysis(market, pool[market], pool, dateTime, null, null, options)
    const known = buildCombinedAnalysis(market, pool[market], pool, dateTime, null, row.openPanel, options)
    for (const analysis of [pre, known]) {
      assert.equal(analysis.status, "ready", `${market}/${date}: ${analysis.reason}`)
      assert.equal(analysis.targetDate, date)
    }
    assert.equal(pre.knownOpenSutta, null)
    assert.equal(known.knownOpenSutta, calculateSutta(row.openPanel))
    console.log(JSON.stringify({ date, market, actual: [panelIndex.get(row.openPanel), panelIndex.get(row.closePanel)],
      open: encode(pre, "open", row, pool), close: encode(pre, "close", row, pool), known: encode(known, "close", row, pool, pre) }))
  }
}
