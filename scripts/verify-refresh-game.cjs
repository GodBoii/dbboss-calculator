// No live Supabase, chart, push or WhatsApp traffic.
const assert = require("node:assert/strict")
const { NextRequest } = require("next/server")
require("../research/dp_panel_v3/ts-loader.cjs")
const { selectOneShot } = require("../src/lib/one-shot.ts")
const { getRecordISODate } = require("../src/lib/db.ts")

async function verifyGame() {
  let response
  global.self = { postMessage: value => { response = value } }
  require("../src/lib/combined-analysis.worker.ts")
  const { markets } = require("../backtest_reports/2026-10-18/reliability/source.json")
  const date = "2026-10-16"
  const allMarkets = Object.fromEntries(Object.entries(markets).map(([market, rows]) =>
    [market,rows.filter(r => getRecordISODate(r) < date)]))
  for (const side of ["open","close"]) {
    const data = { market:"Sridevi", records:allMarkets.Sridevi, allMarkets, forecastOnly:true,
      knownOpenPanel:side==="open"?null:"360", knownOpenSutta:null, useMarketCalendar:false,
      analysisDateISO:date+"T12:00:00+05:30", copyCount:5 }
    await self.onmessage({data})
    const full = response
    assert.equal(full.kind,"live")
    const picks = full.analysis[side]
    for (const oneShot of [true,false]) {
      response = null
      await self.onmessage({data:{...data,game:{side,oneShot}}})
      assert.deepEqual(response,{kind:"game",targetDate:date,declaredOpenPanel:data.knownOpenPanel,
        topFive:picks.topFiveSuttas.slice(0,5).map(p=>p.sutta), absentDigits:picks.absentDigits,
        oneShot:oneShot?selectOneShot(picks):null})
      const bytes = value => Buffer.byteLength(JSON.stringify(value))
      assert(bytes(response)<bytes(full)/100)
      console.log(side,oneShot?"One Shot":"Top 5",bytes(full),"to",bytes(response),"JSON bytes")
    }
  }
}

async function verifyRefresh() {
  const id = require.resolve("../src/lib/live-results/supabase-server.ts")
  let queries=0, monitors=0, last=null
  const client = {from:()=>client,select:()=>client,order:()=>client,limit:()=>client,
    async maybeSingle(){queries++;return {data:last}}}
  require.cache[id]={id,filename:id,loaded:true,exports:{getSupabaseAdmin:()=>client}}
  process.env.RESULT_MONITOR_SECRET="test"
  global.fetch=async()=>{monitors++;return Response.json({ok:true})}
  const {POST}=require("../src/app/api/live-results/refresh/route.ts")
  const request=new NextRequest("https://example.invalid/api/live-results/refresh",{method:"POST"})
  const responses=await Promise.all(Array.from({length:100},()=>POST(request)))
  for (const response of responses) assert.deepEqual(await response.json(),{ok:true})
  assert.equal(queries,1)
  assert.equal(monitors,1)
  last={started_at:new Date().toISOString()}
  assert.equal((await (await POST(request)).json()).throttled,true)
  assert.equal(queries,2)
  assert.equal(monitors,1)
  console.log("100 concurrent refreshes shared one monitor and released the request")
}
verifyGame().then(verifyRefresh).catch(error=>{console.error(error);process.exitCode=1})

