const test = require("node:test")
const assert = require("node:assert/strict")
const root = require("node:fs").existsSync("/model/scripts") ? "/model" : ".."
const { createRun } = require(root + "/scripts/run-303030.cjs")
const { slots } = require(root + "/scripts/game-303030.cjs")
const { ALL_PANELS: panels } = require(root + "/src/lib/predictor/panel-utils.ts")
const { splitSlip } = require("./test-message.cjs")

const day = slots("2026-12-25")
function simulation() {
  let stored
  const messages = []
  const io = {
    now: () => day[0].sendAt,
    load: () => structuredClone(stored),
    save: s => { stored = structuredClone(s) },
    log: () => {},
    outcome: async () => "000",
    forecast: async slot => ({ ...slot, panels, suttas: [0,1,2,3,4,5,6,7,8,9], present: [1,2],
      absent: [3,4], dp: panels.filter(p => new Set(p).size === 2).slice(0,20) }),
    split: splitSlip,
    target: async () => ({ sendMessage: async text => {
      messages.push(text)
      return { id: { _serialized: String(messages.length) } }
    }, id: { _serialized: "test@g.us" }}),
  }
  return { io, messages, at: ms => { io.now = () => ms } }
}

test("only the original winning block gets a heart, once across restarts", async () => {
  for (const index of [0, 1, 2, -1]) {
    const { io, messages, at } = simulation()
    const reactions = []
    io.getMessage = async id => ({
      id: { _serialized: id }, fromMe: true, to: "test@g.us", body: messages[Number(id) - 1],
      react: async emoji => reactions.push([id, emoji]),
    })
    await createRun(io)()
    const game = io.load().pending
    io.outcome = async () => game.bet.lines[index]?.picks[0] ?? "000"
    at(day[0].result)
    await createRun(io)()
    await createRun(io)()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(reactions, index < 0 ? [] : [[String(index + 1), "❤️"]])
    assert.equal(messages.length, 3)
  }
})

test("unverified messages and reaction failures leave settlement intact", async () => {
  for (const failure of ["group", "body", "offline"]) {
    const { io, messages, at } = simulation()
    const logs = []
    let attempts = 0
    io.log = label => logs.push(label)
    io.getMessage = async id => ({
      id: { _serialized: id }, fromMe: true, to: failure === "group" ? "other@g.us" : "test@g.us",
      body: messages[failure === "body" ? 1 : 0],
      react: async () => { attempts++; throw Error("offline") },
    })
    const tick = createRun(io)
    await tick()
    io.outcome = async () => io.load().pending.bet.lines[0].picks[0]
    at(day[0].result)
    await tick()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(attempts, failure === "offline" ? 1 : 0)
    assert.ok(logs.includes("Winning reaction failed"))
    assert.equal(io.load().entries[0].gross, 1500)
    assert.equal(io.load().pending, null)
  }
})

test("all 20 slots repeat the market, side and date with no extra labels at every stake", async () => {
  for (const slot of day) {
    for (const multiplier of [1, 2, 4, 8]) {
      const { io, at, messages } = simulation()
      io.save({ date: slot.date, last: 0, multiplier, net: 0, pending: null })
      at(slot.sendAt)
      await createRun(io)()
      const heading = slot.market + (slot.side === "open" ? " Open" : " Close") + "\n" + slot.date
      const lines = io.load().pending.text.split("\n\n")
      assert.equal(messages.length, 3)
      messages.forEach((text, i) => {
        assert.doesNotMatch(text, /Dummy|Block/)
        assert.equal(text, heading + "\n\n" + lines[i+1] +
          "\n\nTotal - ₹" + ([300,150,150][i] * multiplier))
      })
    }
  }
})

test("prepare early, send three once, resume after restart, four misses stop until next IST day", async () => {
  const { io, messages, at } = simulation()
  const tick = createRun(io)
  at(day[0].sendAt - 90000)
  await tick()
  assert.equal(messages.length,0)
  at(day[0].sendAt)
  await tick()
  await tick()
  assert.equal(messages.length,3)
  assert.match(messages[2], /Total - ₹150$/)
  const restart = createRun(io)
  await restart()
  at(day[1].sendAt)
  await restart()
  assert.equal(messages.length,6)
  assert.match(messages[5], /Total - ₹300$/)
  for (const i of [2,3]) {
    at(day[i].sendAt)
    await createRun(io)()
    assert.equal(io.load().pending.bet.total,600 * 2 ** i)
  }
  for (const slot of day.slice(4)) {
    at(slot.sendAt)
    await restart()
  }
  assert.equal(messages.length,12)
  assert.equal(io.load().stopped,true)
  assert.equal(io.load().net,-8100)
  at(day[0].sendAt + 86400000)
  await restart()
  assert.match(messages[14],/Total - ₹150$/)
})

test("missing results allow a base ticket, hit resets even when remaining net is negative", async () => {
  const { io, messages, at } = simulation()
  const tick = createRun(io)
  await tick()
  at(day[1].sendAt)
  await tick()
  io.outcome = async () => null
  at(day[2].sendAt)
  await tick()
  assert.equal(messages.length,9)
  assert.equal(io.load().queue[0].bet.total,600)
  io.outcome = async () => io.load().pending.bet.lines[1].picks[0]
  at(day[2].sendAt + 31000)
  await tick()
  assert.equal(io.load().net,-120)
  assert.match(messages[8],/Total - ₹150$/)
})

test("a saved two-miss stop stays closed across the upgrade",async()=>{
  const {io,at,messages}=simulation()
  io.save({ date:day[0].date, last:day[1].result, multiplier:4, net:-1620, stopped:true })
  at(day[2].sendAt)
  await createRun(io)()
  assert.equal(messages.length,0)
  assert.equal(io.load().net,-1620)
  at(day[0].sendAt+86400000)
  await createRun(io)()
  assert.equal(io.load().pending.bet.total,600)
})

test("a partial delivery persists a pause across restarts", async () => {
  const { io, at } = simulation()
  let calls = 0
  io.target = async () => ({ sendMessage: async () => {
    if (++calls === 2) throw Error("offline")
    return { id: { _serialized: "one" } }
  }})
  await assert.rejects(createRun(io)(),/offline/)
  at(day[1].sendAt)
  await createRun(io)()
  assert.equal(calls,2)
  assert.equal(io.load().partial,true)
})

test("a forecast arriving late cannot send", async () => {
  const { io, at, messages } = simulation()
  const forecast = io.forecast
  io.forecast = slot => { at(slot.sendAt + 60000); return forecast(slot) }
  await createRun(io)()
  assert.equal(messages.length,0)
})

test("Main Bazar close resolves after midnight against the original date", async () => {
  const { io, at } = simulation()
  const tick = createRun(io)
  at(day.at(-1).sendAt)
  await tick()
  at(day.at(-1).result - 1)
  await tick()
  assert.equal(io.load().date,"2026-12-25")
  io.outcome = async slot => { assert.equal(slot.date,"2026-12-25"); return "000" }
  at(day.at(-1).result)
  await tick()
  assert.equal(io.load().date,"2026-12-26")
  assert.equal(io.load().multiplier,1)
})

for (const [first, second] of [[4,5],[7,8],[13,14],[17,18]]) {
  test("overlap with restart: " + day[first].market + " → " + day[second].market + " " + day[second].side, async () => {
    const { io, at, messages } = simulation()
    io.save({date: day[0].date,last:0,multiplier:8,net:-3780})
    at(day[first].sendAt)
    await createRun(io)()
    at(day[second].sendAt)
    await createRun(io)()
    await createRun(io)()
    assert.equal(messages.length,6)
    assert.equal(io.load().pending.bet.total,4800)
    assert.equal(io.load().queue[0].bet.total,600)
    assert(messages[3].startsWith(day[second].market))
    assert.match(messages[5],/Total - ₹150$/)
    at(day[first].result)
    await createRun(io)()
    assert(io.load().stopped)
    assert.equal(io.load().pending.slot.market,day[second].market)
    io.outcome = async () => io.load().pending.bet.lines[0].picks[0]
    at(day[second].result)
    await createRun(io)()
    assert.equal(io.load().net,-7140)
    assert.equal(io.load().entries.length,2)
    assert(io.load().stopped)
    assert.equal(io.load().pending,null)
    assert.equal(messages.length,6)
  })
}

test("two overlapping ₹600 misses advance to ₹2400 even if results arrive out of order",async()=>{
  const {io,at,messages}=simulation()
  const tick=createRun(io)
  for (const i of [4,5]) { at(day[i].sendAt); await tick() }
  const calls=[]
  let late=true
  io.outcome=async slot=>{
    calls.push(slot.market)
    return late && slot.market==="Milan Day" ? null : "000"
  }
  at(day[5].result)
  await tick()
  assert.deepEqual(calls,["Milan Day"])
  assert.equal(io.load().net,0)
  late=false
  at(day[6].sendAt)
  await tick()
  assert.deepEqual(calls,["Milan Day","Milan Day","Rajdhani Day"])
  assert.equal(messages.length,9)
  assert.equal(io.load().net,-1080)
  assert.equal(io.load().pending.bet.total,2400)
  assert.equal(io.load().stopped,false)
})

test("forecast retry, conflicting result and recovery before deadline",async()=>{
  const {io,at,messages}=simulation()
  const tick=createRun(io)
  const valid=io.forecast
  at(day[0].sendAt-80000)
  io.forecast=async()=>null
  await tick()
  at(day[0].sendAt-50000)
  io.forecast=async()=>{throw Error("network")}
  await assert.rejects(tick(),/network/)
  at(day[0].sendAt)
  io.forecast=valid
  await tick()
  io.outcome=async()=>{throw Error("conflict")}
  at(day[1].sendAt-90000)
  await tick()
  io.outcome=async()=>"000"
  at(day[1].sendAt)
  await tick()
  assert.equal(messages.length,6)
  assert.equal(io.load().pending.bet.total,1200)
})

test("wrong market or duplicate message ID cannot commit a game",async()=>{
  const {io}=simulation()
  const valid=io.forecast
  io.forecast=async slot=>({...await valid(slot),market:"Kalyan"})
  await assert.rejects(createRun(io)())
  assert(!io.load().pending)
  io.forecast=valid
  io.target=async()=>({sendMessage:async()=>({id:{_serialized:"duplicate"}})})
  await assert.rejects(createRun(io)(),/Duplicate/)
  assert(io.load().partial)
})

test("stress: concurrent ticks and restarts across 100 complete 20-show days",async()=>{
  const {io,at,messages}=simulation()
  io.outcome=async()=>io.load().pending.bet.lines[0].picks[0]
  for(let i=0;i<100;i++){
    const date=new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10)
    const shows=slots(date)
    for(const s of shows){
      at(s.sendAt)
      const tick=createRun(io)
      await Promise.all(Array.from({length:50},()=>tick()))
      await createRun(io)()
      at(s.result)
      // Only advance to settlement here if no later send time comes first.
      if(!shows.some(other=>other.sendAt>s.sendAt && other.sendAt<=s.result)) await tick()
    }
    assert.equal(messages.length,(i+1)*60)
    assert.equal(io.load().date,new Date(Date.UTC(2026,0,2+i)).toISOString().slice(0,10))
  }
})

test("incident replay with monitoring, lost forecast retry, receipt tracking and hishob reconciliation", async t=>{
  const os = require("node:os")
  const fs = require("node:fs")
  const dir = fs.mkdtempSync(os.tmpdir()+"/v2-replay-")
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const {createMonitor}=require("./verification.cjs")
  const {summary}=require("./hishob.cjs")
  const {io,at,messages}=simulation()
  at(day[4].sendAt)
  io.audit=createMonitor(dir,()=>io.now(),()=>{})
  io.save({date:day[4].date,net:-540,opening:-540,last:day[3].result,multiplier:2})
  const tick=createRun(io)
  await tick()
  at(day[5].sendAt)
  await tick()
  assert.equal(messages.length,6)
  assert.match(messages[3],/^Rajdhani Day Open/)
  for(let i=1;i<=6;i++)io.audit.ack(String(i),3)
  const previous=io.load()
  const hit=previous.pending.bet.lines[0].picks[0]
  io.outcome=async slot=>slot.market==="Milan Day"?hit:"000"
  at(day[4].result+547000)
  await tick()
  at(day[5].result)
  await tick()
  const report=io.audit.report(io.load())
  assert.match(report,/Rajdhani Day open settled overlap ₹600 accepted 3\/3 delivered 3\/3/)
  assert.match(summary(io.load()),/Profit ₹840/)
  const valid=io.forecast
  io.forecast=async()=>{throw Error("network")}
  at(day[6].sendAt-80000)
  await assert.rejects(tick(),/network/)
  io.forecast=valid
  at(day[6].sendAt)
  await tick()
  assert.equal(io.load().pending.bet.total,1200)
  assert.match(io.audit.report(io.load()),/Kalyan open submitted ₹1200/)
})

test("adaptive scheduling visits every send second and result, including midnight",()=>{
  const {idleDelay}=require(root+"/scripts/run-303030.cjs")
  const start=Date.parse(day[0].date+"T00:00:00+05:30")
  let ticks=0
  for(let t=start;t<start+86400000;t+=idleDelay(t,day)) {
    ticks++
    for(const s of day) if(t>=s.sendAt-90000 && t<s.sendAt+60000)
      assert.equal(idleDelay(t,day),1000)
  }
  assert(ticks<6500)
  for(const slot of day) {
    assert.equal(idleDelay(slot.sendAt-92000,day),2000)
    assert.equal(idleDelay(slot.result-1000,day,{slot}),1000)
    assert.equal(idleDelay(slot.sendAt+59999,day),1000)
  }
})

test("forecast pool ignores Supreme outages and still requires all fitted histories",async()=>{
  const {gameCharts}=require(root+"/scripts/sutta-top5-live-input.cjs")
  const {POOLED_ANALYSIS_MARKETS}=require(root+"/src/lib/analysis-markets.ts")
  let calls=0
  for(const {market} of day){
    const {sources}=await gameCharts(market,async name=>{
      calls++
      if(name.startsWith("Supreme")) throw Error(name)
      return {records:[]}
    })
    assert.deepEqual(Object.keys(sources),POOLED_ANALYSIS_MARKETS)
  }
  assert.equal(calls,240)
  await assert.rejects(gameCharts("Kalyan",async name=>{
    if(name==="Madhur Day") throw Error(name)
    return {records:[]}
  }), /Madhur Day/)
})

test("a pause during target lookup prevents a send and paused games settle at the submitted amount", async () => {
  const { io, messages, at } = simulation()
  const settings = { base: 4800, limit: 1, paused: false }
  io.settings = () => settings
  const target = io.target
  io.target = async () => { settings.paused = true; return target() }
  await createRun(io)()
  assert.equal(messages.length, 0)
  io.target = target
  settings.paused = false
  await createRun(io)()
  assert.equal(messages.length, 3)
  assert.equal(io.load().pending.bet.total, 4800)
  settings.base = 120
  settings.paused = true
  at(day[0].result)
  await createRun(io)()
  assert.equal(io.load().net, -4320)
  assert.equal(io.load().stopped, true)
  assert.equal(io.load().stopMisses, 1)
  settings.paused = false
  at(day[2].sendAt)
  await createRun(io)()
  assert.equal(messages.length, 3)
})
