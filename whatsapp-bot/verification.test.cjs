const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { slots } = require(root + "/scripts/game-303030.cjs")
const { createMonitor } = require("./verification.cjs")
const day = slots("2026-12-25")
function fixture(t){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"v2-audit-"))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  let time=day[0].sendAt
  const make=()=>createMonitor(dir,()=>time,()=>{})
  const monitor=make()
  monitor.heartbeat()
  monitor.reportHeartbeat()
  return { monitor, make, at:n=>{time=n} }
}
const game={overlap:true,bet:{total:600}}

test("early acknowledgements, pending receipts, persistence and recovery",t=>{
  const {monitor:m,make,at}=fixture(t)
  m.ack("a",2)
  m.submitted(day[0],["a","b","c"],[0,1,0],game)
  assert.match(m.report(),/overlap ₹600 accepted 2\/3 delivered 1\/3/)
  at(day[0].sendAt+125000)
  const restarted=make()
  restarted.heartbeat()
  restarted.reportHeartbeat()
  assert.match(restarted.report(),/acceptance unconfirmed/)
  restarted.ack("a",1)
  restarted.ack("c",3)
  restarted.ack("b",2)
  assert.deepEqual(restarted.issues(),[])
  assert.match(restarted.report(),/accepted 3\/3 delivered 3\/3/)
  restarted.ack("b",-1)
  assert.match(restarted.report(),/acceptance unconfirmed/)
})

test("heartbeat, repeated errors, overdue result and partial alerts",t=>{
  const {monitor:m,at}=fixture(t)
  assert.deepEqual(m.issues(),[])
  at(day[0].sendAt+181000)
  assert.equal(m.issues().length,2)
  for(let i=0;i<3;i++){
    m.heartbeat(Error("failed"))
    m.reportHeartbeat(Error("failed"))
  }
  assert.match(m.report(),/scheduler errors: failed/)
  assert.match(m.report(),/hishob errors: failed/)
  m.heartbeat()
  m.reportHeartbeat()
  assert.deepEqual(m.issues(),[])
  at(day[0].result+601000)
  const status=m.report({partial:true,pending:{slot:day[0]}})
  assert.match(status,/partial submission/)
  assert.match(status,/overdue result/)
})

test("expected stop, forecast error and complete downtime are distinguished",t=>{
  const {monitor:m,at}=fixture(t)
  m.inspect({stopped:true,date:day[0].date})
  at(day[0].sendAt+60000)
  m.inspect({stopped:true,date:day[0].date})
  assert.match(m.report(),/skipped daily stop/)
  m.event(day[1],"retry",{reason:"no verified forecast"})
  at(day[1].sendAt+60000)
  m.inspect({})
  assert.match(m.report(),/missed no verified forecast/)
  at(day[2].sendAt+60000)
  m.inspect({})
  assert.match(m.report(),/Time Bazar open missed send window elapsed/)
})

test("stress: 100000 monitor cycles and duplicate receipts keep stable counts",t=>{
  const {monitor:m,make,at}=fixture(t)
  for(const [i,s] of day.entries()){
    at(s.sendAt)
    const ids=[0,1,2].map(k=>i+"-"+k)
    m.submitted(s,ids,[1,1,1],game)
    for(let j=0;j<5000;j++){
      m.ack(ids[j%3],2)
      m.inspect({})
      m.heartbeat()
      if(j%100===0) m.reportHeartbeat()
    }
    assert.deepEqual(m.issues(),[])
  }
  const text=make().report()
  assert.equal(text.match(/delivered 3\/3/g).length,20)
  assert.doesNotMatch(text,/missed/)
})
