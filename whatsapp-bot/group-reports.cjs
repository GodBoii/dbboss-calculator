const fs = require("node:fs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { slots, eligible } = require(root + "/scripts/game-303030.cjs")
const { indiaISODate } = require(root + "/src/lib/india-time.ts")
const { summary } = require("./hishob.cjs")

const day = 86400000
const dateAt = ms => indiaISODate(new Date(ms))
const money = n => "₹" + n.toLocaleString("en-IN")
const read = path => fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : null
const pending = state => state?.pending ? 1 + (state.queue?.length ?? 0) : 0
const misses = state => state?.stopMisses ?? Math.log2(state?.multiplier ?? 1)

function history(period, dir, now, current) {
  const today = dateAt(now)
  const count = period === "week" ? 7 : period === "month" ? Number(today.slice(-2)) : 1
  const end = period === "yesterday" ? now - day : now
  const dates = Array.from({ length: count }, (_, i) => dateAt(end - (count - i - 1) * day))
  const records = dates.map(date => current?.date === date ? current : read(dir + "/hishob-" + date + ".json"))
    .filter(s => s && (s.last || s.pending || s.waiting || s.entries?.length))
  const range = count === 1 ? dates[0] : dates[0] + " to " + dates.at(-1)
  if (!records.length) return "No games recorded • " + range
  const waiting = records.filter(s => s.waiting || s.pending)
  const note = waiting.length ? "\nPending results excluded • " + waiting.map(s => s.date + (s.pending ? " (" + pending(s) + ")" : "")).join(", ") : ""
  if (count === 1) return summary(records[0]) + note
  const rows = records.flatMap(s => s.entries ?? [])
  const wins = rows.filter(r => r.gross).length
  const total = key => rows.reduce((sum, r) => sum + r[key], 0)
  return ["*Hishob • " + range + "*", ...records.map(s => s.date + " • " + money(s.net)),
    "Settled " + rows.length + " | Pass " + wins + " | Fail " + (rows.length - wins),
    "Played " + money(total("stake")) + " | Payout " + money(total("gross")),
    "Commission " + money(total("stake") / 10),
    records.some(s => s.opening || !s.entries && s.last) ? "Earlier games may appear only in net." : "",
    "*Net " + money(records.reduce((sum, s) => sum + s.net, 0)) + "*"].filter(Boolean).join("\n") + note
}

function report(command, group, now, state) {
  const { dir, config, schedule } = group
  const { base, limit, paused, stopDate } = config
  const date = dateAt(now)
  const today = state?.date === date ? state : null
  if (command.startsWith("hishob")) return history(command.split(" ")[1], dir, now, state)
  const reason = !schedule ? "Off • send enable to start" : state?.partial ? "Partial send • server review required" :
    today?.stopped ? "Daily miss limit reached" : stopDate === date ? "Stopped today" : paused ? "Paused" :
    state?.pending && !today ? "Waiting for earlier results" : null
  const stake = base * (today?.pending ? 1 : today?.multiplier ?? 1)
  if (command === "next") {
    if (reason) return reason
    for (const ms of [now, now + day]) {
      const d = dateAt(ms)
      const slot = slots(d).find(s => s.sendAt + 60000 > now && !schedule.isHoliday(s) &&
        (!today || d !== date || eligible(today, s)))
      if (slot) return ["*Next scheduled • " + slot.market + " " + slot.side + "*",
        d + " " + new Date(slot.sendAt + 330 * 60000).toISOString().slice(11,16) + " IST",
        "Estimated " + money(d === date ? stake : base) + " • subject to results and forecast"].join("\n")
    }
    return "No scheduled slot today or tomorrow."
  }
  const lines = ["*Group games • " + (reason ?? "Enabled") + "*", "Starting amount " + money(base),
    "Consecutive misses " + misses(today) + "/" + limit, "Pending " + pending(state)]
  if (!reason) lines.push("Estimated next amount " + money(stake))
  if (paused && reason !== "Paused") lines.push("Paused until resume")
  if (command === "settings") lines.push("Progression " + Array.from({length: limit}, (_, i) => money(base * 2 ** i)).join(" → "),
    "Split 50/25/25 • Commission 10%", "Automatic daily hishob • IST")
  return lines.join("\n")
}

module.exports = { read, dateAt, misses, report }
