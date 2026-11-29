const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { gunzipSync } = require("node:zlib")
if (!require.extensions[".ts"]) require("../../research/dp_panel_v3/ts-loader.cjs")

const { rankFittedClosePanels } = require("../../src/lib/combined-close-model.ts")
const { ALL_PANELS, calculateSutta } = require("../../src/lib/predictor/panel-utils.ts")
const { historicalCutoffISO } = require("../../src/lib/prediction-contract.ts")


const snapshot = path.join(__dirname, "../../backtest_reports/2026-11-29/weekday-panel-source.csv.gz")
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
const [replayDirectory, expectedFile] = process.argv.slice(3)
const expected = JSON.parse(fs.readFileSync(expectedFile, "utf8"))
const replay = fs.readdirSync(replayDirectory).filter(name => /^v2-1000-\d+\.jsonl$/.test(name))
  .flatMap(name => fs.readFileSync(path.join(replayDirectory, name), "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line)))
assert.equal(replay.length, 1028)
for (const channel of ["close_pre", "close_known"]) {
  const reference = new Map(expected[channel].map(row => [row.market + "|" + row.date, row.indices]))
  const totals = { rows: 0, sets: 0, identicalOrder: 0, runtimeHits: 0, referenceHits: 0 }
  const mismatches = []
  for (const row of replay) {
    const output = row.outputs[channel]
    const [top, originalSp, originalDp] = output.heads
    const fill = (original, kind, count) => [...new Set([...original, ...output.full])]
      .filter(i => !top.includes(i) && new Set(ALL_PANELS[i]).size === kind).slice(0, count)
    const baseOrder = [...new Set([...top, ...fill(originalSp, 3, 30), ...fill(originalDp, 2, 20), ...output.full])]
      .map(index => ALL_PANELS[index])
    const cutoff = historicalCutoffISO(row.iso)
    const histories = Object.fromEntries(Object.entries(charts).map(([market, history]) =>
      [market, history.filter(result => result.dateRangeEnd >= cutoff && result.dateRangeEnd < row.iso)]))
    const forecast = rankFittedClosePanels({ market: row.market, target: row.iso, histories, baseOrder,
      day: weekdays[new Date(row.iso + "T00:00:00Z").getUTCDay()], open: channel === "close_pre" ? "unknown" : "panel" })
    const indices = reference.get(row.market + "|" + row.iso)
    assert(forecast?.length === 60 && new Set(forecast).size === 60)
    const referencePicks = indices.map(index => ALL_PANELS[index])
    const sameSets = referencePicks.every(panel => forecast.includes(panel))
    totals.rows++
    totals.sets += Number(sameSets)
    totals.identicalOrder += Number(forecast.every((panel, i) => panel === referencePicks[i]))
    totals.runtimeHits += Number(forecast.includes(ALL_PANELS[output.actual]))
    totals.referenceHits += Number(indices.includes(output.actual))
    if (!sameSets) mismatches.push(row.market + " " + row.iso)
  }
  console.log(channel, totals)
  assert.equal(totals.rows, totals.sets, "Runtime shortlist mismatch " + mismatches.join(", "))
}
