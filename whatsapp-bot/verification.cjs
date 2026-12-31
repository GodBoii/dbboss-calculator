const fs = require("node:fs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { slots } = require(root + "/scripts/game-303030.cjs")
const { indiaISODate } = require(root + "/src/lib/india-time.ts")
const minute = 60000
const label = s => s.market + " " + s.side
const clock = ms => new Date(ms + 330 * minute).toISOString().slice(11,19)

function createMonitor(dir, now = Date.now, log = console.log) {
  const path = dir + "/verification.json"
  const data = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path,"utf8")) : { rows: [], since: now() }
  if (!fs.existsSync(path)) persist()
  let beat = 0, reportBeat = 0, failures = 0, reportErrors = 0
  let lastError = "", lastReportError = "", currentDate, today
  const early = new Map()
  function persist() {
    fs.writeFileSync(path+".tmp", JSON.stringify(data), { mode: 0o600, flush: true })
    fs.renameSync(path+".tmp",path)
  }
  function event(slot, status, fields = {}) {
    let row = data.rows.find(r => r.sendAt === slot.sendAt)
    if (!row) {
      row = { ...slot }
      data.rows.push(row)
      if (data.rows.length > 140) data.rows.shift()
    }
    if (row.status === status && Object.entries(fields).every(([k,v])=>row[k]===v)) return
    Object.assign(row, fields, {status, at: now()})
    persist()
    log("V2", slot.date, clock(slot.sendAt), label(slot), status, fields.reason ?? "")
  }
  function isHoliday(slot) {
    return data.rows.some(r => r.sendAt === slot.sendAt && r.status === "skipped" && r.reason === "market holiday")
  }
  function recordHolidays(timetable, board, state) {
    for (const slot of timetable) {
      const declaration = board.get(slot.market)
      if (declaration?.kind !== "holiday" || declaration.date !== slot.date) continue
      if ([state?.pending, ...(state?.queue ?? [])].some(g => g?.slot.sendAt === slot.sendAt)) continue
      const row = data.rows.find(r => r.sendAt === slot.sendAt)
      // Preserve delivery evidence and unrelated failures when restarting mid-day.
      if (row && !["preparing", "ready", "retry", "waiting"].includes(row.status)
        && !(row.status === "missed" && row.reason === "no verified forecast")) continue
      event(slot, "skipped", { reason: "market holiday" })
    }
  }
  function inspect(state, paused = false) {
    const time = now()
    const date = indiaISODate(new Date(time))
    if (date !== currentDate) {
      today = slots(date)
      currentDate = date
    }
    for (const slot of today) {
      if (slot.sendAt > time) break
      if (slot.sendAt + minute <= data.since) continue
      const row = data.rows.find(r=>r.sendAt===slot.sendAt)
      if (row && !["preparing","ready","retry","waiting"].includes(row.status)) continue
      const game = [state?.pending,...(state?.queue ?? [])].find(g=>g?.slot.sendAt===slot.sendAt)
      if (game) {
        event(slot, state.partial ? "partial" : "submitted", { ids: game.ids, acks: game.ids.map(()=>0), submitted: slot.sendAt })
        continue
      }
      const blocked = state?.partial ? "partial submission" :
        paused ? "admin pause" : state?.date === date && state.stopped ? "daily stop" :
        state?.pending && state.date !== date ? "prior day unresolved" : null
      if (blocked && time < slot.sendAt + minute) event(slot,"waiting",{reason:blocked})
      else if (time >= slot.sendAt + minute) {
        const reason = row?.reason || blocked || "send window elapsed"
        event(slot, ["daily stop", "admin pause"].includes(reason) ? "skipped" : "missed", {reason})
      }
    }
  }
  function ack(id, value) {
    const row = data.rows.findLast(r=>r.ids?.includes(id))
    if (!row) {
      if (early.size >= 100) early.delete(early.keys().next().value)
      early.set(id,value)
      return
    }
    const i = row.ids.indexOf(id)
    if (value <= row.acks[i] && value !== -1) return
    row.acks[i] = value
    persist()
    log("V2 receipt",label(row),i+1,value)
  }
  function submitted(slot, ids, acks, game) {
    const values = ids.map((id,i)=>early.get(id) ?? acks[i] ?? 0)
    ids.forEach(id=>early.delete(id))
    event(slot,"submitted",{ids:[...ids],acks:values,reason:(game.overlap ? "overlap " : "")+"₹"+game.bet.total,submitted:now()})
  }
  function issues(state) {
    const time = now(), alerts = []
    if (!beat || time-beat > 90000) alerts.push("scheduler heartbeat stale")
    if (!reportBeat || time-reportBeat > 180000) alerts.push("hishob heartbeat stale")
    if (failures >= 3) alerts.push("scheduler errors: "+lastError)
    if (reportErrors >= 3) alerts.push("hishob errors: "+lastReportError)
    if (state?.partial) alerts.push("partial submission, check group")
    if (state?.pending && time-state.pending.slot.result > 10*minute)
      alerts.push("overdue result: "+label(state.pending.slot))
    for (const r of data.rows) {
      if (time-r.sendAt > 60*minute) continue
      if (r.status === "missed") alerts.push(label(r)+" missed: "+r.reason)
      if (r.acks?.some(a=>a<0 || (a===0 && time-r.submitted>2*minute)))
        alerts.push(label(r)+" WhatsApp acceptance unconfirmed")
    }
    return alerts
  }
  function report(state) {
    const alerts = issues(state)
    return ["IST | "+(alerts.join(" | ") || "OK"),...data.rows.slice(-20).map(r =>
      [r.date,clock(r.sendAt),label(r),r.status,r.reason,
        r.acks && "accepted "+r.acks.filter(a=>a>=1).length+"/3 delivered "+r.acks.filter(a=>a>=2).length+"/3",
        r.actual && "result "+r.actual].filter(Boolean).join(" "))].join("\n")
  }
  return { event, inspect, submitted, ack, issues, report, isHoliday, recordHolidays,
    heartbeat(error) {
      beat = now()
      failures = error ? failures+1 : 0
      lastError = error?.message ?? ""
    },
    reportHeartbeat(error) {
      reportBeat = now()
      reportErrors = error ? reportErrors+1 : 0
      lastReportError = error?.message ?? ""
    },
  }
}
module.exports = { createMonitor }
