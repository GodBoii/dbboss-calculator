const assert = require("node:assert/strict")
const fs = require("node:fs")
const { fork } = require("node:child_process")
const args = process.argv.slice(2)
const mode = args.filter(arg => ["--bands","--sp-study","--sp-2025"].includes(arg))
assert(mode.length <= 1, "Choose a single replay mode")
const priorYear = mode[0] === "--sp-2025"
const study = priorYear || args.includes("--sp-study")
const bands = study || args.includes("--bands")
const [out, shard, count] = args.filter(arg => !mode.includes(arg))

assert(out, "node scripts/compare-bot-panels.cjs scratch/panel-run")
const file = i => out + "/" + i + ".jsonl"

async function run() {
  if (shard === "--report") {
    report(fs.readFileSync(out + "/scores.jsonl","utf8").trim().split("\n").map(line => JSON.parse(line)))
    return
  }
  if (shard === undefined) {
    fs.mkdirSync(out)
    const n = Math.min(8, require("node:os").availableParallelism())
    await Promise.all(Array.from({length:n}, (_, i) => new Promise((resolve,reject) =>
      fork(__filename,[out,i,n,...mode]).on("exit",code => code === 0 ? resolve() : reject(Error("Replay failed " + i))))))
    const rows = Array.from({length:n}, (_,i) => fs.readFileSync(file(i),"utf8")).join("")
    fs.writeFileSync(out + "/scores.jsonl", rows.trim().split("\n").sort().join("\n")+"\n")
    if (!bands) report(rows.trim().split("\n").map(line => JSON.parse(line)))
    return
  }
  const { record } = require("../research/digit_context_v1/forward_open_single.cjs")
  const { POOLED_ANALYSIS_MARKETS: pool, ANALYSIS_MARKET_URLS } = require("../src/lib/analysis-markets.ts")
  const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
  const { analyzeMarket } = require("../src/lib/predictor/analyze.ts")
  const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
  const { nextExpectedMarketDate } = require("../src/lib/market-history-freshness.ts")
  const { scheduledModel } = require("../src/lib/scheduled-panels.ts")
  const names = Object.keys(ANALYSIS_MARKET_URLS)
  const archive = Object.fromEntries(names.map(m => [m,new Map()]))
  const input = fs.readFileSync("backtest_reports/2026-12-25/replay.csv.gz")
  const lines = require("node:zlib").gunzipSync(input).toString().trim().split(/\r?\n/)
  const scheduled = new Set(require("./game-ladder.cjs").schedule("2026-12-24").map(s => s.market))
  if (bands) {
    lines.push(...fs.readFileSync("research/panel_bands/extension.csv","utf8").trim().split(/\r?\n/))
    if (shard === "0") fs.writeFileSync(out + "/history.csv",lines.join("\n")+"\n")
  }
  for (const line of lines) {
    const [date,m,o,c] = line.split(",")
    assert(!archive[m].has(date) && /^\d{6}$/.test(o+c))
    archive[m].set(date,record(m,[date,o,c]))
  }
  const dates = [...new Set(names.flatMap(m => [...archive[m].keys()]))]
    .filter(d => {
      if (priorYear) return d.startsWith("2025-")
      if (study) return d >= "2026-01-01"
      return bands ? d >= "2026-07-04" : d.startsWith("2026-")
    }).sort()
  const list = picks => picks.map(p => p.panel)
  const unique = (panels,kind) => [...new Set(panels)].filter(p => new Set(p).size === kind)
  for (let i=Number(shard); i<dates.length; i+=Number(count)) {
    const date = dates[i], start = historicalCutoffISO(date)
    const history = Object.fromEntries(names.map(m => [m,[...archive[m]].filter(([d]) => d>=start && d<date).map(([,r]) => r)]))
    const core = Object.fromEntries(pool.map(m => [m,history[m]]))
    const time = new Date(date+"T12:00:00+05:30")
    for (const market of names) {
      if (bands && (!study || priorYear) && !scheduled.has(market)) continue
      const today = archive[market].get(date), prior = history[market]
      if (!today || nextExpectedMarketDate(prior,date)!==date) continue
      for (const side of ["open","close"]) {
        const knownOpenPanel = side==="close" ? today.openPanel : null
        const actual = today[side+"Panel"]
        const kind = [null,"TP","DP","SP"][new Set(actual).size]
        if (kind==="TP" || (study && kind!=="SP")) continue
        const v1 = analyzeMarket(market,prior,{...core,[market]:prior},time,{knownOpenPanel})
        const result = buildCombinedAnalysis(market,prior,core,time,null,knownOpenPanel,
          {includeLegacyPanelShortlists:false,includePanelProbabilities:false})
        assert.equal(result.status,"ready",result.reason)
        assert.equal(result.targetDate,date)
        const v2 = result[side], panels = list(v2.rankedPanels)
        const a = kind==="SP" ? list(v1.spPanelPicks[side]) : list(v1[side+"DpPicks"])
        const b = kind==="SP" ? unique(panels,3) : unique([...list(v2.dpPicks),...panels],2)
        assert.equal(unique(a,new Set(actual).size).length,30)
        assert.equal(a.length,30)
        assert(b.length>=60)
        const rank = picks => picks.indexOf(actual)+1
        const row = {date,market,side,kind,v1:rank(a),v2:rank(b.slice(0,30)),
          second:rank(b.slice(30,60)),mixedSecond:rank(b.filter(p => !a.includes(p)).slice(0,30))}
        if (bands) Object.assign(row,{actual,a,b})
        if (study) {
          row.scheduled = scheduled.has(market)
          row.first = scheduledModel(market,side,"SP")==="V1" ? a : b.slice(0,30)
        }
        fs.appendFileSync(file(shard),JSON.stringify(row)+"\n")
      }
    }
    if (i%40<Number(count)) console.log(shard,date)
  }
}
run().catch(error => { console.error(error); process.exitCode=1 })

function report(rows) {
  const { schedule } = require("./game-ladder.cjs")
  const { ANALYSIS_MARKET_URLS } = require("../src/lib/analysis-markets.ts")
  const scheduled = new Set(schedule("2026-12-24").map(s => s.market))
  const recent = rows.filter(r => r.date >= "2026-07-04")
  const lines = [
    "# WhatsApp Top 30 panel replay",
    "",
    "The table counts exact hits on matching panel types. Each score is V1 hits / V2 hits out of n draws. Triples cannot hit either list. The scheduled markets are marked with *. Ties keep V2.",
    "",
    "The selection period starts July 4, after the July 3 DP model training cutoff. The full year includes fitting dates. For a separate check, the July–September winner is frozen before scoring October 1 through December 25. These are historical comparisons with current model code and fitted weights. The later check tests the selection rule only. Small differences can easily reverse.",
    "",
    "| Market | Side | Type | Jan–Dec 25 | Jul 4–Dec 25 | Pick | Jul 4–Sep | Oct–Dec 25 |",
    "|---|---|---|---|---|---|---|---|",
  ]
  const hits = (data,key) => data.filter(r => r[key]).length
  const score = data => hits(data,"v1")+" / "+hits(data,"v2")+" of "+data.length
  const best = data => hits(data,"v1") > hits(data,"v2") ? "v1" : "v2"
  const routes = {}
  const check = []
  for (const market of Object.keys(ANALYSIS_MARKET_URLS)) {
    const live = scheduled.has(market)
    for (const side of ["open","close"]) {
      for (const kind of ["SP","DP"]) {
        const all = rows.filter(r => r.market===market && r.side===side && r.kind===kind)
        const data = all.filter(r => r.date >= "2026-07-04")
        const early = data.filter(r => r.date < "2026-10-01")
        const late = data.filter(r => r.date >= "2026-10-01")
        assert(early.length && late.length)
        const pick = best(data)
        lines.push("| "+[market+(live?" *":""),side,kind,score(all),score(data),pick.toUpperCase(),score(early),score(late)].join(" | ")+" |")
        if (!live) continue
        if (pick==="v1") (routes[market] ??= []).push(side+kind)
        for (const r of late) {
          const selected = best(early)
          check.push({...r,selected:r[selected],extra:selected==="v1"?r.mixedSecond:r.second})
        }
      }
    }
  }
  lines.push("", "## Scheduled markets", "",
    "| Window | Type | Draws | V1 | V2 | Mixed | V2 second SP | Mixed second SP |",
    "|---|---|---:|---:|---:|---:|---:|---:|")
  for (const [label,sample] of [["Selection (in sample)",recent.filter(r => scheduled.has(r.market)).map(r => {
    const v1 = routes[r.market]?.includes(r.side+r.kind)
    return {...r,selected:v1?r.v1:r.v2,extra:v1?r.mixedSecond:r.second}
  })],["Later check",check]]) {
    for (const kind of ["SP","DP"]) {
      const data = sample.filter(r => r.kind===kind)
      const totals = ["v1","v2","selected","second","extra"].map((key,i) =>
        kind==="DP" && i>2 ? "—" : hits(data,key))
      lines.push("| "+[label,kind,data.length,...totals].join(" | ")+" |")
    }
  }
  lines.push("", "## Method", "",
    "Run `node scripts/compare-bot-panels.cjs scratch/panel-run` with a new output directory on Node 24. The frozen December 25 archive ends with a partial day. Each forecast uses up to 28 months of prior completed records and the bot's fitted market pool. Close receives the same market's declared Open. Calendar-ineligible dates are skipped. No daily stops, delivery delays or stake changes are simulated.",
    "",
    "V1 uses its native SP and DP lists. V2 follows the scheduled ticket order, with the first 30 singles from the full ranking and 20 specialist doubles extended to 30 from the full ranking without repeats. The second SP group takes the next 30 unused V2 singles after the first group is fixed.", "")
  fs.writeFileSync(out+"/comparison.md",lines.join("\n"))
  console.log(routes)
}
