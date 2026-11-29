const assert = require("node:assert/strict")
const fs = require("node:fs")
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
const { computeJodiAnalysis, buildContextFromResult } = require("../src/lib/predictor/jodi.ts")
const { improveJodiClosePicks } = require("../src/lib/predictor/jodi-close-picks.ts")
const { buildCloseSuttaRanking } = require("../src/lib/sutta-model/production.ts")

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
const score = (picks, field, actual, limit) => Number(picks.slice(0, limit).some(pick => pick[field] === actual))

for (const [index, [market, history]] of Object.entries(charts).entries()) {
  if (index % Number(shards) !== Number(shard)) continue
  const targets = [...history]
  for (const [dateRangeEnd, [openPanel, closePanel]] of Object.entries(scoreOnly[market] ?? {})) {
    if (history.some(row => row.dateRangeEnd === dateRangeEnd)) continue
    targets.push({ dateRangeEnd, openPanel, closePanel, external: true,
      day: weekdays[new Date(dateRangeEnd + "T00:00:00Z").getUTCDay()],
      openSutta: calculateSutta(openPanel), closeSutta: calculateSutta(closePanel) })
  }
  for (const row of targets) {
    const iso = row.dateRangeEnd
    if (iso < start || iso > end || !weekdays.slice(1, 5).includes(row.day)) continue
    const cutoff = historicalCutoffISO(iso)
    const past = (rows) => rows.filter(draw => draw.dateRangeEnd >= cutoff && draw.dateRangeEnd < iso)
    const own = past(history)
    assert(own.length >= 180, market + " " + iso)
    const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(name => [name, past(charts[name] ?? [])]))
    const all = { ...pool, [market]: own }
    const date = new Date(iso + "T12:00:00+05:30")
    const v1 = analyzeMarket(market, own, all, date, { knownOpenPanel: null })
    assert(v1)
    const jodi = computeJodiAnalysis(row.openSutta, row.openPanel, own, buildContextFromResult(v1), v1.closeDpKindContext,
      { includeFullPanelOrder: true })
    const newJodi = improveJodiClosePicks(jodi, market, own, all, date)
    const v1PreSutta = buildCloseSuttaRanking(v1.closePicks, v1.closeSuttaDroughts, own, market, null, all, date)
    const v1Sutta = buildCloseSuttaRanking(newJodi.adjustedClosePicks, v1.closeSuttaDroughts, own, market, row.openSutta, all, date)
    const pre = buildCombinedAnalysis(market, own, all, date)
    const baseline = buildCombinedAnalysis(market, own, all, date, null, row.openPanel, { panelPolicy: "baseline" })
    const current = buildCombinedAnalysis(market, own, all, date, null, row.openPanel)
    for (const result of [pre, baseline, current]) assert.equal(result.status, "ready", result.reason)
    assert.deepEqual(current.close.panelPicks, baseline.close.panelPicks)
    const panel = (picks) => score(picks, "panel", row.closePanel, 10)
    const sutta = (picks) => score(picks, "sutta", row.closeSutta, 6)
    console.log(JSON.stringify({ iso, market, external: row.external ?? false, actual: [row.openPanel, row.closePanel],
      pre: [panel(v1.closePanelPicks), sutta(v1PreSutta), panel(pre.close.panelPicks), sutta(pre.close.suttas)],
      p1: [panel(jodi.adjustedClosePanelPicks)], s1: [sutta(v1Sutta)],
      p2: [panel(baseline.close.panelPicks)], s2: [sutta(baseline.close.suttas)],
      new: { p1: panel(newJodi.adjustedClosePanelPicks), s1: sutta(v1Sutta),
        p2: panel(current.close.panelPicks), s2: sutta(current.close.suttas) } }))
  }
}
