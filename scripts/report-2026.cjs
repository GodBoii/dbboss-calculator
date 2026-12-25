// Generate calendar reports from a finished replay and optionally enforce exact parity.
const fs = require("node:fs")
const path = require("node:path")
const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const [out, baseline] = process.argv.slice(2)
const read = (dir,name) => fs.readFileSync(path.join(dir,name),"utf8")
const raw=read(out,"draws.jsonl")
const rows=raw.trim().split("\n").map(line=>JSON.parse(line))
assert.equal(rows.length,730)
assert.equal(new Set(rows.map(r=>r.date+r.model)).size,730)
const fields=["daysWithData","modelDraws","calendarSkips","top5Hits","top10PanelHits","sharedDraws","played","hits","misses","stake","gross","commission","net","stopDays"]
function monday(date) {
  const d=new Date(date+"T00:00Z")
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7)
  return d.toISOString().slice(0,10)
}
const sums=(arr,field)=>arr.reduce((n,x)=>n+x[field],0)
const last=rows.filter(r=>r.draws.length).at(-1).date
const reports=[]
for (const [name,bucket] of Object.entries({daily:d=>d,weekly:monday,monthly:d=>d.slice(0,7),annual:d=>d.slice(0,4)})) {
  const lines=[["model","periodStart","coverage",...fields].join(",")]
  for(const model of ["bot","web"]) {
    const groups=new Map()
    for(const {date,draws,entries,net,stopped} of rows.filter(r=>r.model===model)) {
      const key=bucket(date)
      const g=groups.get(key)??{counts:fields.map(()=>0),start:date,end:date}
      g.end=date
      const scored=draws.filter(d=>d.prediction)
      const stake=sums(entries,"stake"), gross=sums(entries,"gross"), hits=entries.filter(e=>e.gross>0).length
      assert.equal(net,gross-stake+stake/10)
      assert.equal(entries.length,draws.filter(d=>d.stake).length)
      const values=[Number(scored.length>0),scored.length,draws.length-scored.length,sums(scored,"digitHit"),
        sums(scored,"top10Hit"),scored.filter(d=>d.ticket).length,entries.length,hits,entries.length-hits,
        stake,gross,stake/10,net,Number(stopped)]
      values.forEach((v,i)=>g.counts[i]+=v)
      groups.set(key,g)
    }
    for(const [key,g] of groups) {
      const coverage=g.start>last?"future":g.end>=last?"partial":g.counts[0]?"observed":"no outcomes"
      const line=[model,key,coverage,...(g.counts[0]?g.counts:fields.map(()=>""))].join(",")
      lines.push(line)
      if(name==="annual") console.log(line)
    }
  }
  const csv=lines.join("\n")+"\n"
  fs.writeFileSync(path.join(out,name+".csv"),csv)
  reports.push(name+".csv")
}
const digest=createHash("sha256").update(raw).digest("hex")
console.log("Ledger",digest)
if(baseline) {
  for(const name of ["input.sha256","draws.jsonl",...reports])
    assert(read(out,name)===read(baseline,name),"Replay mismatch in "+name)
  console.log("Exact parity for both models, ordered predictions, tickets, settlements and every calendar report")
}
