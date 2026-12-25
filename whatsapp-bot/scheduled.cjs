const fs = require("node:fs")
const assert = require("node:assert/strict")
const { setTimeout: delay } = require("node:timers/promises")
const { createRun, describe } = require("/model/scripts/run-303030.cjs")
const { gameForecast, readChart } = require("/model/scripts/sutta-top5-live-input.cjs")
const { ANALYSIS_MARKET_URLS } = require("/model/src/lib/analysis-markets.ts")
const { getRecordISODate } = require("/model/src/lib/db.ts")
const { readResultBoard } = require("/model/src/lib/result-availability.ts")
const { splitSlip } = require("./test-message.cjs")

const path = "/data/v2-test.json"
const load = () => fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : null
function save(state) {
  fs.writeFileSync(path + ".tmp", JSON.stringify(state), { mode: 0o600, flush: true })
  fs.renameSync(path + ".tmp", path)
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

function start(client, name, receipts, ready) {
  const id = receipts[0]?.groupId
  assert(id?.endsWith("@g.us") && receipts.length === 3 &&
    receipts.every(r => r?.groupId === id && r.name === name && r.status === "submitted"),
    "Scheduled test requires the group verified by all three dummy receipts")
  async function target() {
    const group = await client.getChatById(id)
    assert(group?.isGroup && group.id._serialized === id &&
      group.name.trim().toLowerCase() === name.trim().toLowerCase(), "Test group identity changed")
    return group
  }

  const tick = createRun({ load, save, now: Date.now, forecast: gameForecast,
    split: splitSlip, outcome, target, log: console.log })
  let verified = false
  async function monitor() {
    for (;;) {
      try {
        if (ready()) {
          if (!verified) {
            await target()
            verified = true
            console.log("V2 test group verified, 20-minute schedule active")
          }
          await tick()
        }
      } catch (error) {
        console.error("V2 test", error.message)
        await delay(5000)
      }
      await delay(1000)
    }
  }
  monitor().catch(error => console.error("Schedule stopped", error.message))
  return () => verified ? describe(load()) : "verifying group"
}

module.exports = { start, outcome }
