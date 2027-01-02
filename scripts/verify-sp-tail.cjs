const assert = require("node:assert/strict")
const fs = require("node:fs")
const { gunzipSync } = require("node:zlib")
const { record } = require("../research/digit_context_v1/forward_open_single.cjs")
const { prepare } = require("./game-303030.cjs")
const { splitSlip } = require("../whatsapp-bot/test-message.cjs")
const { scheduledPanels } = require("./sutta-top5-live-input.cjs")
const { schedule } = require("./game-ladder.cjs")
const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
const { scheduledModel, v1PanelLists } = require("../src/lib/scheduled-panels.ts")
const { POOLED_ANALYSIS_MARKETS } = require("../src/lib/analysis-markets.ts")
const { top30Dp } = require("../src/lib/repeated-dp.ts")
const date = "2027-01-01"
const history = gunzipSync(fs.readFileSync("backtest_reports/2026-12-25/replay.csv.gz")).toString().trim()
const extra = fs.readFileSync("research/panel_bands/extension.csv","utf8").trim()
const histories = {}, opens = {}
for (const line of (history+"\n"+extra).split(/\r?\n/)) {
  const [d,m,o,c] = line.split(",")
  if (d === date) opens[m] = o
  if (d < date) (histories[m] ??= []).push(record(m,[d,o,c]))
}
const pool = Object.fromEntries(POOLED_ANALYSIS_MARKETS.map(m=>[m,histories[m]]))
const time = new Date(date+"T12:00:00+05:30")
let response
global.self = {postMessage(value) {response = value}}
require("../src/lib/combined-analysis.worker.ts")

async function verify() {
  let changed = 0
  const expected = {}
  for (const {market,side} of schedule(date)) {
    const open = side === "open" ? null : opens[market]
    const result = buildCombinedAnalysis(market,pool[market],pool,time,null,open,
      {includeLegacyPanelShortlists:false,includePanelProbabilities:false})
    assert.equal(result.status,"ready",result.reason)
    const picks = result[side]
    const row = {market,side,date,panels:picks.rankedPanels.map(p=>p.panel),dp:picks.dpPicks.map(p=>p.panel),
      suttas:picks.suttas.map(p=>p.sutta),present:picks.presentDigits,absent:picks.absentDigits}
    const v1 = v1PanelLists(row,pool,open,{sp:true,dp:true})
    const sp = row.panels.filter(p=>new Set(p).size===3)
    const first = scheduledModel(market,side,"SP")==="V1" ? v1.singles : sp.slice(0,30)
    const dp = scheduledModel(market,side,"DP")==="V1" ? v1.doubles : top30Dp(row.dp,row.panels)
    const previous = sp.filter(p=>!first.includes(p)).slice(0,30)
    const {bet,text} = prepare(scheduledPanels(row,pool,open),1)
    const blocks = bet.lines.map(line=>line.picks)
    assert.deepEqual(blocks[0],first)
    assert.deepEqual(blocks[2],dp)
    const ridge = !["Time Bazar","Kalyan","Milan Day"].includes(market)
    if (ridge) {
      assert.notDeepEqual(new Set(blocks[1]),new Set(previous))
      changed++
    } else assert.deepEqual(blocks[1],previous)
    splitSlip(text,1).forEach((message,i)=>{
      const shuffled = message.split("\n\n")[1].split(" - ₹")[0].match(/\d{3}/g)
      assert.deepEqual(new Set(shuffled),new Set(blocks[i]))
    })
    await self.onmessage({data:{market,records:histories[market],allMarkets:histories,analysisDateISO:time.toISOString(),
      knownOpenPanel:open,knownOpenSutta:null,copyCount:5,forecastOnly:true,useMarketCalendar:false}})
    assert.equal(response.kind,"live",response.message)
    assert.deepEqual(response.analysis.prediction.scheduledGame[side],{date,side,ridge,first,second:blocks[1],dp})
    expected[market+side] = blocks
  }
  assert.equal(changed,14)
  if (process.argv[2]) fs.writeFileSync(process.argv[2],JSON.stringify({expected,histories,opens}))
  console.log("20 frontend and bot tickets match. 14 ridge tails, 6 unchanged. All first SP and DP blocks preserved.")
}
verify().catch(error=>{console.error(error);process.exitCode=1})
