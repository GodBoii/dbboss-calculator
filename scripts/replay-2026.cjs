// Offline, walk-forward V2 replay. Run from the repository root with an empty output directory.
const fs = require("node:fs")
const path = require("node:path")
const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { fork } = require("node:child_process")
const [out, index, count] = process.argv.slice(2)
assert(out, "node scripts/replay-2026.cjs <output-directory>")
const input = fs.readFileSync("backtest_reports/2026-12-25/replay.csv.gz")
const hash = data => createHash("sha256").update(data).digest("hex")
const dates = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10))
const part = i => path.join(out, i+".jsonl")
async function main() {
  if (index === undefined) {
    fs.mkdirSync(out, {recursive:true})
    fs.writeFileSync(path.join(out,"input.sha256"),hash(input),{flag:"wx"})
    const jobs = Math.min(8, require("node:os").availableParallelism())
    await Promise.all(Array.from({length:jobs},(_,i)=>new Promise((resolve,reject)=>{
      fork(__filename,[out,i,jobs]).on("exit",code=>code===0?resolve():reject(Error("Shard failed "+i)))
    })))
    const lines = Array.from({length:jobs},(_,i)=>fs.readFileSync(part(i),"utf8").trim().split("\n")).flat().sort()
    assert.equal(new Set(lines.map(line=>JSON.parse(line).date)).size,365)
    fs.writeFileSync(path.join(out,"draws.jsonl"),lines.join("\n")+"\n")
    return
  }
  const { slots, next } = require("./game-303030.cjs")
  const { ticket } = require("./game-ladder.cjs")
  const { record } = require("../research/digit_context_v1/forward_open_single.cjs")
  const { POOLED_ANALYSIS_MARKETS: pool, ANALYSIS_MARKET_URLS } = require("../src/lib/analysis-markets.ts")
  const { buildCombinedAnalysis } = require("../src/lib/combined-prediction.ts")
  const { historicalCutoffISO } = require("../src/lib/prediction-contract.ts")
  const { nextExpectedMarketDate } = require("../src/lib/market-history-freshness.ts")
  let response
  global.self = {postMessage: value=>{response=value}}
  require("../src/lib/combined-analysis.worker.ts")
  const names = Object.keys(ANALYSIS_MARKET_URLS)
  const archive = Object.fromEntries(names.map(m=>[m,new Map()]))
  for (const line of require("node:zlib").gunzipSync(input).toString().trim().split("\n")) {
    const [date,m,o,c] = line.split(",")
    assert(!archive[m].has(date) && /^\d{6}$/.test(o+c))
    archive[m].set(date,record(m,[date,o,c]))
  }
  for (let i=Number(index); i<dates.length; i+=Number(count)) {
    const date=dates[i], start=historicalCutoffISO(date)
    const prior=Object.fromEntries(names.map(m=>[m,[...archive[m]].filter(([d])=>d>=start&&d<date).map(([,r])=>r)]))
    const core=Object.fromEntries(pool.map(m=>[m,prior[m]]))
    const timetable=slots(date)
    for(const model of ["bot","web"]) {
      let state={date,net:0,multiplier:1,last:0}
      const draws=[]
      function settleUntil(time) {
        while(state.pending && state.pending.slot.result<=time) {
          const {market,side}=state.pending.slot
          state=next(state,archive[market].get(date)[side+"Panel"])
          // Preserve the two-miss policy of the frozen December 2026 regression report.
          if (state.multiplier > 2) state.stopped = true
        }
      }
      const extra=names.filter(m=>!timetable.some(s=>s.market===m))
      const schedule=model==="bot"?timetable:timetable.concat(extra.flatMap(market=>["open","close"].map(side=>({market,side}))))
      for (const slot of schedule) {
        const {market,side}=slot, today=archive[market].get(date)
        if (!today) continue
        const actual=today[side+"Panel"], known=side==="close"?today.openPanel:null
        const records=prior[market], analysisDateISO=date+"T12:00:00+05:30"
        let result
        if(model==="web") {
          response=null
          await self.onmessage({data:{market,records,allMarkets:prior,analysisDateISO,knownOpenPanel:known,
            knownOpenSutta:null,copyCount:5,forecastOnly:true}})
          assert.equal(response.kind,"live",response.message)
          result=response.analysis
        } else {
          result=buildCombinedAnalysis(market,records,core,new Date(analysisDateISO),null,known,
            {includeLegacyPanelShortlists:false,includePanelProbabilities:false})
        }
        assert.equal(result.status,"ready",result.reason)
        const draw={market,side,actual}
        draws.push(draw)
        if(result.targetDate!==date || (model==="bot" && !known && nextExpectedMarketDate(records,date)!==date)) {
          draw.skipped="calendar"
          continue
        }
        const picks=result[side]
        const row={market,side,date,panels:picks.rankedPanels.map(x=>x.panel),dp:picks.dpPicks.map(x=>x.panel),
          suttas:picks.suttas.map(x=>x.sutta),present:picks.presentDigits,absent:picks.absentDigits}
        draw.prediction=hash(JSON.stringify(result))
        draw.top5=(picks.topFiveSuttas??picks.suttas).slice(0,5).map(x=>x.sutta)
        draw.digitHit=Number(draw.top5.includes(today[side+"Sutta"]))
        draw.top10Hit=Number(picks.panelPicks.some(x=>x.panel===actual))
        if(!slot.sendAt) continue
        settleUntil(slot.sendAt)
        const bet=ticket(row,"30+30+30",state.pending || state.stopped ? 1 : state.multiplier)
        draw.ticket=hash(JSON.stringify(bet.lines.map(x=>x.picks)))
        if(state.stopped) continue
        draw.stake=bet.total
        const game={slot,bet,overlap:!!state.pending}
        if(state.pending) (state.queue??=[]).push(game)
        else state.pending=game
      }
      settleUntil(Infinity)
      fs.appendFileSync(part(index),JSON.stringify({date,model,draws,entries:state.entries??[],net:state.net,stopped:!!state.stopped})+"\n")
    }
    if(i%40<Number(count))console.log(index,date)
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})

