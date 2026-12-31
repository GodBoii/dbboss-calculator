const fs = require("node:fs")
const assert = require("node:assert/strict")
const { setTimeout: delay } = require("node:timers/promises")
const { createRun, describe } = require("/model/scripts/run-303030.cjs")
const { gameForecast, sharedChart: readChart } = require("/model/scripts/sutta-top5-live-input.cjs")
const { ANALYSIS_MARKET_URLS } = require("/model/src/lib/analysis-markets.ts")
const { getRecordISODate } = require("/model/src/lib/db.ts")
const { readResultBoard } = require("/model/src/lib/result-availability.ts")
const { splitSlip } = require("./test-message.cjs")
const { reporter, lastClose, recover } = require("./hishob.cjs")
const { createMonitor } = require("./verification.cjs")

function start(client, { id, name, dir, settings, ready }) {
  const path = dir + "/v2-test.json"
  const load = () => fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : null
  function save(state) {
    fs.writeFileSync(path + ".tmp", JSON.stringify(state), { mode: 0o600, flush: true })
    fs.renameSync(path + ".tmp", path)
  }

  return run(client, { id, name, dir, settings, ready, load, save })
}

async function outcome({ market, date, side }) {
  const [chart, board] = await Promise.all([
    readChart(market, ANALYSIS_MARKET_URLS[market]).catch(() => null),
    readResultBoard(new Date(), AbortSignal.timeout(5000)),
  ])
  const rows = chart?.records.filter(r => getRecordISODate(r) === date) ?? []
  const listed = rows.length === 1 && rows[0][side + "Panel"]
  const declaration = board.get(market)
  const confirmed = declaration?.kind === "reported" && declaration.date === date && declaration[side]
  if (listed && confirmed && listed !== confirmed) throw Error("Result sources disagree")
  return listed || confirmed || null
}

function verifiedId(name, receipts) {
  const id = receipts[0]?.groupId
  assert(id?.endsWith("@g.us") && receipts.length === 3 &&
    receipts.every(r => r?.groupId === id && r.name === name && r.status === "submitted"),
    "Scheduled test requires the group verified by all three dummy receipts")
  return id
}

function run(client, { id, name, dir, settings, ready, load, save }) {
  async function target() {
    const group = await client.getChatById(id)
    assert(group?.isGroup && group.id._serialized === id &&
      (!name || group.name.trim().toLowerCase() === name.trim().toLowerCase()), "Test group identity changed")
    return group
  }

  const charts = new Map()
  async function chart(market) {
    const cached = charts.get(market)
    if (cached && Date.now() < cached.until) return cached.value
    const value = await readChart(market, ANALYSIS_MARKET_URLS[market])
    charts.set(market, { value, until: Date.now() + 15 * 60000 })
    return value
  }
  const audit = createMonitor(dir)
  const reports = reporter(dir, { target, stoppedToday: date => settings().stopDate === date,
    closed: (date, now) => lastClose(date, now, chart, outcome, audit.isHoliday) })
  function persist(state) {
    save(state)
    reports.save(state)
  }
  const tick = createRun({ settings, load, save: persist, now: Date.now, forecast: slot => gameForecast(slot, true), audit,
    getMessage: id => client.getMessageById(id),
    readCalendar: () => readResultBoard(new Date(), AbortSignal.timeout(5000), true),
    split: splitSlip, outcome, target, log: console.log })
  let verified = false
  async function monitor() {
    for (;;) {
      try {
        if (ready()) {
          if (!verified) {
            const group = await target()
            const state = load()
            if (state?.last && !state.entries) {
              try {
                const messages = await group.fetchMessages({ limit: 80, fromMe: true })
                const restored = await recover(state, messages, outcome)
                save(restored)
                console.log("Recovered settled shows", restored.entries.length)
              } catch {
                console.warn("Earlier breakdown unavailable, preserving saved net")
              }
            }
            reports.save(load())
            verified = true
            audit.reportHeartbeat()
            console.log("V2 test group verified, 20-minute schedule active")
          }
          const wait = await tick()
          audit.heartbeat()
          await delay(wait)
          continue
        }
      } catch (error) {
        audit.heartbeat(error)
        console.error("V2 test", error.message)
        await delay(5000)
      }
      await delay(1000)
    }
  }
  monitor().catch(error => console.error("Schedule stopped", error.message))
  async function reportLoop() {
    for (;;) {
      if (verified && ready()) {
        try {
          await reports.check(Date.now())
          audit.reportHeartbeat()
        } catch (error) {
          audit.reportHeartbeat(error)
          console.error("Hishob", error.message)
        }
      }
      await delay(30000)
    }
  }
  reportLoop().catch(error => console.error("Hishob stopped", error.message))
  return {
    ack: audit.ack,
    isHoliday: audit.isHoliday,
    status: () => verified ? describe(load(), settings().base) : "verifying group",
    report: () => verified && ready() ? [...reports.issues(), audit.report(load())].join("\n") : "WhatsApp or group not ready",
    issues: () => verified && ready() ? [...audit.issues(load()), ...reports.issues()] : ["WhatsApp or group not ready"],
  }
}

module.exports = { start, outcome, verifiedId }
