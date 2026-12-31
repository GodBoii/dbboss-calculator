const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { summary, recover, lastClose, reporter } = require("./hishob.cjs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { slots, next, prepare } = require(root + "/scripts/game-303030.cjs")
const { ALL_PANELS: panels } = require(root + "/src/lib/predictor/panel-utils.ts")
const { splitSlip } = require("./test-message.cjs")
const date = "2026-12-25"
const day = slots(date)
const final = day.at(-1)
const start = { date, last: 0, multiplier: 1, net: 0 }
function game(slot, factor) {
  return prepare({ ...slot, panels, suttas: [0,1,2,3,4,5,6,7,8,9], present: [1,2],
    absent: [3,4], dp: panels.filter(p => new Set(p).size === 2).slice(0,20) }, factor)
}
const first = game(day[0],1)
const second = game(day[1],2)
const loss = next({ ...start, pending: first }, "000")
const twice = next({ ...loss, pending: second }, "000")
const third = game(day[2],4)
const fourth = game(day[3],8)
const thrice = next({ ...twice, pending: third }, "000")
const stopped = next({ ...thrice, pending: fourth }, "000")

test("recover all four levels and preserve the original stop reason", async () => {
  const messages = [first,second,third,fourth].flatMap((g,i) => splitSlip(g.text,2 ** i).map(body =>
    ({ body, fromMe:true, timestamp:g.slot.sendAt/1000 })))
  const restored = await recover({ ...stopped,entries:undefined },messages,async () => "000")
  assert.deepEqual(restored,stopped)
  const text = summary(restored)
  for (const value of ["Total played ₹9,000","Commission (10%) ₹900","4 consecutive misses","Loss ₹8,100"])
    assert(text.includes(value))
  assert.match(summary({ ...twice, stopped:true }),/2 consecutive misses/)
})

test("recover the earlier three-message slips only when the ledger balances", async () => {
  const messages = [first,second].flatMap((g,i) => splitSlip(g.text,i+1).map(body =>
    ({ body, fromMe:true, timestamp: g.slot.sendAt/1000 })))
  const actual = second.bet.lines[2].picks[0]
  const settled = next({ ...loss,pending:second },actual)
  const outcome = async slot => slot.side === "open" ? "000" : actual
  const restored = await recover({ ...settled, entries: undefined },messages,outcome)
  assert.deepEqual(restored,settled)
  await assert.rejects(recover(settled,messages.slice(1),outcome))
  await assert.rejects(recover({ ...settled,net:0 },messages,outcome))
  const text = summary(restored)
  for (const value of ["Played 2 | Pass 1 | Fail 1","Total played ₹1,800","Payout ₹3,000",
    "Commission (10%) ₹180","Profit ₹1,380"]) assert(text.includes(value))
  assert.match(summary(twice),/Loss ₹1,620/)
  assert.match(summary({ ...settled, entries:undefined, opening:undefined }),/Earlier games net ₹1,380/)
})

test("final result must be confirmed for the original market day", async () => {
  const charts = async () => ({records:[]})
  assert.equal(await lastClose(date,final.result-1,charts,async()=>true),false)
  assert.equal(await lastClose(date,final.result,charts,async()=>null),false)
  assert.equal(await lastClose(date,final.result,charts,async slot=>{
    assert.equal(slot.market,"Main Bazar")
    assert.equal(slot.date,date)
    return "456"
  }),true)
})

test("skip inactive late markets on a short trading day",async()=>{
  const records = Array.from({length:40},(_,i)=> {
    const monday = new Date(Date.UTC(2026,11,21-7*Math.floor(i/5)))
    return {dateRangeStart:monday.toISOString().slice(0,10).split("-").reverse().join("/"),
      day:["Monday","Tuesday","Wednesday","Thursday","Friday"][i%5]}
  })
  const chart = async market=>({records:market==="Sridevi Night"?[]:records})
  assert.equal(await lastClose("2026-12-27",Date.parse("2026-12-27T20:30:00+05:30"),chart,
    async slot=>slot.market==="Sridevi Night"?"123":null),true)
})

test("early stop sends once after outstanding games settle, without checking last close",async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"report-"))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const sent = []
  const io = { closed:async()=>assert.fail("unexpected close check"),target:async()=>({sendMessage:async text=>{
    sent.push(text)
    return {id:{_serialized:"demo"}}
  }}) }
  const r = reporter(dir,io)
  r.save({...stopped,pending:{slot:day[4],overlap:true}})
  await r.check(day[4].sendAt)
  r.save({...stopped,partial:true})
  await r.check(day[4].result)
  assert.equal(sent.length,0)
  r.save(stopped)
  await r.check(day[4].result)
  await reporter(dir,io).check(final.result+60000)
  assert.deepEqual(sent,[summary(stopped)])
})

test("an active day still waits for the confirmed last close",async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"report-"))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const sent = []
  let confirmed = false
  const r = reporter(dir,{
    closed:async()=>confirmed,
    target:async()=>({sendMessage:async text=>{
      sent.push(text)
      return {id:{_serialized:"demo"}}
    }}),
  })
  r.save(twice)
  await r.check(final.result)
  assert.equal(sent.length,0)
  confirmed = true
  await r.check(final.result+30000)
  assert.deepEqual(sent,[summary(twice)])
})

test("no duplicate after an uncertain report submission",async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"report-"))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let attempts=0
  const io={closed:async()=>true,target:async()=>({sendMessage:async()=>{attempts++;throw Error("offline")}})}
  const r=reporter(dir,io)
  r.save(stopped)
  await assert.rejects(r.check(final.result),/offline/)
  const restarted = reporter(dir,io)
  await restarted.check(final.result)
  assert.match(restarted.issues().join(),/Hishob \d{4}-\d{2}-\d{2} unconfirmed/)
  assert.equal(attempts,1)
})

test("manual stop sends a settled report once before close", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manual-stop-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sent = []
  const r = reporter(dir, {
    stoppedToday: date => date === twice.date,
    target: async () => ({ sendMessage: async text => {
      sent.push(text)
      return { id: { _serialized: "manual" } }
    } }),
  })
  r.save({ ...twice, pending: {} })
  await r.check(day[3].result)
  assert.equal(sent.length, 0)
  r.save(twice)
  await r.check(day[3].result)
  await r.check(day[3].result)
  assert.deepEqual(sent, [summary(twice)])
})
