const assert = require("node:assert/strict")
const fs = require("node:fs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { slots, next } = require(root + "/scripts/game-303030.cjs")
const { nextExpectedMarketDate } = require(root + "/src/lib/market-history-freshness.ts")
const { getRecordISODate } = require(root + "/src/lib/db.ts")

const money = n => (n < 0 ? "−" : "") + "₹" + Math.abs(n).toLocaleString("en-IN")

function summary(state) {
  const rows = state.entries ?? []
  const opening = state.opening ?? state.net
  const stake = rows.reduce((sum, r) => sum + r.stake, 0)
  const gross = rows.reduce((sum, r) => sum + r.gross, 0)
  const hits = rows.filter(r => r.gross > 0).length
  const commission = stake / 10
  assert.equal(opening + gross + commission - stake, state.net)
  const lines = ["*Daily Hishob • " + state.date + "*", "V2 30+30+30 • Test", ""]
  if (opening) lines.push("Earlier games net " + money(opening), "Details below cover later games only.", "")
  for (const r of rows) {
    const side = r.side === "open" ? "Open" : "Close"
    lines.push(r.market + " " + side + " • " + r.actual + " • " + (r.gross ? "Pass" : "Fail"),
      money(r.stake) + " played • Net " + money(r.net))
  }
  if (rows.length) lines.push("", "Played " + rows.length + " | Pass " + hits + " | Fail " + (rows.length - hits),
    "Total played " + money(stake), "Payout " + money(gross), "Commission (10%) " + money(commission))
  if (state.stopped) lines.push("Stopped after " + (state.stopMisses ?? 2) + " consecutive misses.")
  lines.push("", "*" + (state.net > 0 ? "Profit " : state.net < 0 ? "Loss " : "Net ") + money(Math.abs(state.net)) + "*")
  return lines.join("\n")
}

// Restore only this worker's earlier three-message sets. Never substitute a new forecast.
async function recover(state, messages, outcome) {
  let reconstructed = { date: state.date, net: 0, multiplier: 1, last: 0 }
  for (const slot of slots(state.date)) {
    if (slot.result > state.last) break
    const header = slot.market + (slot.side === "open" ? " Open" : " Close") + "\n" + slot.date + "\n\n"
    const parts = messages.filter(m => m.fromMe && m.body?.startsWith(header) &&
      m.timestamp * 1000 >= slot.sendAt - 5000 && m.timestamp * 1000 < slot.sendAt + 120000)
    if (!parts.length) continue
    assert.equal(parts.length, 3)
    assert(!reconstructed.stopped)
    const lines = parts.map(({ body }) => {
      const match = body.match(/ - ₹(\d+) se 30 pana/)
      assert(match)
      const picks = body.slice(header.length, match.index).match(/\d{3}/g)
      assert.equal(picks.length, 30)
      const kind = new Set(picks[0]).size === 3 ? "SP" : "DP"
      assert(picks.every(p => new Set(p).size === (kind === "SP" ? 3 : 2)))
      return { kind, picks, amount: Number(match[1]) }
    })
    const factor = reconstructed.multiplier
    assert.deepEqual(lines.map(l => l.kind + l.amount).sort(),
      ["SP"+10*factor, "SP"+5*factor, "DP"+5*factor].sort())
    assert.equal(new Set(lines.flatMap(l => l.picks)).size, 90)
    const bet = { lines, total: 600 * factor }
    reconstructed = next({ ...reconstructed, pending: { slot, bet } }, await outcome(slot))
  }
  for (const key of ["net","last","multiplier"]) assert.equal(reconstructed[key],state[key])
  return { ...state, entries: reconstructed.entries, opening: 0 }
}

async function lastClose(date, now, chart, outcome, isHoliday = () => false) {
  const closes = slots(date).filter(s => s.side === "close").reverse()
  for (const slot of closes) {
    if (isHoliday(slot)) continue
    const { records } = await chart(slot.market)
    const row = records.find(r => getRecordISODate(r) === date)
    if (!row && nextExpectedMarketDate(records,date) !== date) continue
    if (now < slot.result) return false
    return Boolean(await outcome(slot))
  }
  return false
}

function reporter(dir, io) {
  const file = date => dir + "/hishob-" + date + ".json"
  function save(state) {
    if (!state?.last && !state?.pending) return
    const path = file(state.date)
    if (fs.existsSync(path + ".receipt")) return
    const { date, last, net, entries, opening, stopped, stopMisses } = state
    const data = { date, last, net, entries, opening, stopped, stopMisses, waiting: !!state.pending || !!state.partial }
    fs.writeFileSync(path + ".tmp", JSON.stringify(data), { flush: true, mode: 0o600 })
    fs.renameSync(path + ".tmp", path)
  }
  async function check(now) {
    for (const name of fs.readdirSync(dir).filter(n => /^hishob-\d{4}-\d{2}-\d{2}\.json$/.test(n))) {
      const path = dir + "/" + name
      const receipt = path + ".receipt"
      if (fs.existsSync(receipt)) continue
      const snapshot = fs.readFileSync(path,"utf8")
      const state = JSON.parse(snapshot)
      if (state.waiting || !state.last) continue
      if (!state.stopped && !io.stoppedToday?.(state.date)) {
        if (now < Date.parse(state.date+"T20:15:00+05:30")) continue
        if (!await io.closed(state.date,now)) continue
      }
      const text = summary(state)
      const group = await io.target()
      if (snapshot !== fs.readFileSync(path,"utf8")) continue
      fs.writeFileSync(receipt, "unconfirmed", { flag: "wx", flush: true, mode: 0o600 })
      const sent = await group.sendMessage(text)
      assert(sent?.id?._serialized && sent.ack !== -1, "Review hishob delivery")
      fs.writeFileSync(receipt, sent.id._serialized)
      console.log("Hishob submitted", state.date)
    }
  }
  // A marker prevents duplicate reports even if the process lost the send response.
  function issues() {
    return fs.readdirSync(dir).filter(name => /^hishob-\d{4}-\d{2}-\d{2}\.json\.receipt$/.test(name))
      .filter(name => fs.readFileSync(dir + "/" + name, "utf8") === "unconfirmed")
      .map(name => "Hishob " + name.slice(7,17) + " unconfirmed, check group before resolving")
  }
  return { save, check, issues }
}

module.exports = { summary, recover, lastClose, reporter }
