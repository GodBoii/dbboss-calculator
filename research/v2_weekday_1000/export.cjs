const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { gunzipSync } = require("node:zlib")
if (!require.extensions[".ts"]) require("../../research/dp_panel_v3/ts-loader.cjs")

const { buildCombinedAnalysis } = require("../../src/lib/combined-prediction.ts")
const { ALL_PANELS, calculateSutta } = require("../../src/lib/predictor/panel-utils.ts")
const { historicalCutoffISO } = require("../../src/lib/prediction-contract.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../../src/lib/analysis-markets.ts")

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
// Corroborated outcomes from the November daily market audit. These rows can
// be targets and are never added to the histories used to generate predictions.
const scoreOnly = {
  "Rajdhani Day": {
    "2026-11-23": ["234", "599"], "2026-11-24": ["330", "246"],
    "2026-11-25": ["567", "267"], "2026-11-26": ["337", "146"],
  },
  "Madhur Night": {
    "2026-11-16": ["470", "345"], "2026-11-17": ["257", "136"],
    "2026-11-18": ["144", "690"], "2026-11-19": ["256", "260"],
    "2026-11-23": ["556", "377"], "2026-11-24": ["356", "679"],
    "2026-11-25": ["159", "123"], "2026-11-26": ["149", "458"],
  },
}
const panelOrder = new Map(ALL_PANELS.map((panel, index) => [panel, index]))
const channels = ["open", "close_pre", "close_known"]
const frozenBaseline = { openDpPolicy: "baseline" }
const args = [shard, shards].map(Number)
assert(args.every(Number.isInteger) && args[0] >= 0 && args[1] > args[0])

function encode(side, actual) {
  const order = picks => picks.map(pick => panelOrder.get(pick.panel))
  const heads = [order(side.panelPicks), order(side.spPicks), order(side.dpPicks)]
  assert.deepEqual(heads.map(list => new Set(list).size), [10, 30, 20])
  const full = order(side.rankedPanels)
  assert.equal(new Set(full).size, 220)
  return { actual: panelOrder.get(actual), heads, full, suttas: side.suttas.map(pick => pick.sutta) }
}

for (const [index, [market, history]] of Object.entries(charts).entries()) {
  if (index % args[1] !== args[0]) continue
  const targets = [...history]
  for (const [dateRangeEnd, [openPanel, closePanel]] of Object.entries(scoreOnly[market] ?? {})) {
    if (history.some(row => row.dateRangeEnd === dateRangeEnd)) continue
    targets.push({ dateRangeEnd, openPanel, closePanel, day: weekdays[new Date(dateRangeEnd + "T00:00:00Z").getUTCDay()] })
  }
  for (const row of targets) {
    const iso = row.dateRangeEnd
    if (iso < start || iso > end || !weekdays.slice(1, 5).includes(row.day)) continue
    const cutoff = historicalCutoffISO(iso)
    const past = rows => rows.filter(draw => draw.dateRangeEnd >= cutoff && draw.dateRangeEnd < iso)
    const own = past(history)
    assert(own.length >= 180, market + " " + iso)
    const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, past(charts[name] ?? [])]))
    const date = new Date(iso + "T12:00:00+05:30")
    const before = buildCombinedAnalysis(market, own, pool, date, null, null, frozenBaseline)
    const after = buildCombinedAnalysis(market, own, pool, date, null, row.openPanel, frozenBaseline)
    for (const result of [before, after]) assert.equal(result.status, "ready", result.reason)
    const outputs = [encode(before.open, row.openPanel), encode(before.close, row.closePanel), encode(after.close, row.closePanel)]
    console.log(JSON.stringify({ iso, market, open: panelOrder.get(row.openPanel), outputs: Object.fromEntries(channels.map((channel, i) => [channel, outputs[i]])) }))
  }
}
