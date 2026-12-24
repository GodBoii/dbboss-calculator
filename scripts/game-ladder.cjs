const assert = require("node:assert/strict")
const fs = require("node:fs")
require("../research/dp_panel_v3/ts-loader.cjs")
const { MARKET_TIMINGS, RESULT_CHECK_TIMINGS } = require("../src/lib/market-schedule.ts")
const { calculateSutta, canonicalPanel } = require("../src/lib/predictor/panel-utils.ts")

const markets = ["Sridevi", "Time Bazar", "Milan Day", "Rajdhani Day", "Kalyan",
  "Sridevi Night", "Milan Night", "Rajdhani Night", "Kalyan Night", "Main Bazar"]
const games = ["40sp20dp", "30sp30dp", "present2", "present4"]
for (const n of [5, 6, 7]) games.push("top" + n, "avoid" + n, "include" + n, "both" + n)

function schedule(date) {
  const midnight = Date.parse(date + "T00:00:00+05:30")
  return markets.flatMap(market => ["open", "close"].map(side => {
    const key = side + "Minutes"
    const times = [MARKET_TIMINGS, RESULT_CHECK_TIMINGS].map(t => t[market][key])
    return { market, side, date, cutoff: midnight + (Math.min(...times) - 10) * 60000,
      result: midnight + Math.max(...times) * 60000 }
  })).sort((a, b) => a.cutoff - b.cutoff)
}

function ticket(row, game, multiplier = 1) {
  assert(games.includes(game) && markets.includes(row.market))
  const { panels, suttas, present, absent } = row
  for (const [digits, length] of [[suttas, 10], [present, 2], [absent, 2]]) {
    assert(digits.length === length && new Set(digits).size === length &&
      digits.every(d => Number.isInteger(d) && d >= 0 && d <= 9))
  }
  const n = Number(game.at(-1))
  const houses = suttas.slice(0, n)
  const lines = []
  function add(kind, picks, amount) {
    if (picks.length) lines.push({ kind, picks, amount: amount * multiplier })
  }
  if (game.startsWith("top")) add("Sutta", houses, Math.floor(300 / n))
  else {
    assert(new Set(panels).size === 220 && panels.length === 220 && panels.every(p => canonicalPanel(p) === p))
    let eligible = panels
    let [sp, dp, spRate, dpRate] = [20, 10, 12, 6]
    if (game === "40sp20dp") [sp, dp, spRate, dpRate] = [40, 20, 6, 3]
    else if (game === "30sp30dp") [sp, dp, spRate, dpRate] = [30, 30, 7, 3]
    else {
      const digits = [...present]
      if (game === "present4") {
        // Supplement the app pair by frequency in the first 40 ranked panels.
        const sample = panels.slice(0, 40)
        const count = d => sample.filter(p => p.includes(d)).length
        digits.push(...suttas.filter(d => !digits.includes(d)).sort((a,b) => count(b) - count(a)).slice(0, 2))
      }
      eligible = panels.filter(p =>
        (game.startsWith("present") || houses.includes(calculateSutta(p))) &&
        (!(game.startsWith("avoid") || game.startsWith("both")) || absent.every(d => !p.includes(d))) &&
        (game.startsWith("avoid") || digits.some(d => p.includes(d))))
    }
    const singles = eligible.filter(p => new Set(p).size === 3).slice(0, sp)
    const doubles = eligible.filter(p => new Set(p).size === 2).slice(0, dp)
    if (singles.length !== sp || doubles.length !== dp) return null
    add("SP", singles, spRate)
    add("DP", doubles, dpRate)
  }
  return { lines, total: lines.reduce((sum, l) => sum + l.picks.length * l.amount, 0) }
}

function settle(bet, actual, misses, every) {
  assert(typeof actual === "string" && canonicalPanel(actual) === actual)
  const winner = bet.lines.find(l => l.picks.includes(l.kind === "Sutta" ? calculateSutta(actual) : actual))
  const gross = winner ? winner.amount * ({ Sutta: 9, SP: 150, DP: 300 })[winner.kind] : 0
  const next = winner ? 0 : misses + 1
  return { gross, misses: next, multiplier: 2 ** Math.floor(next / every) }
}

function replay(rows, cap, every) {
  assert(Number.isSafeInteger(cap) && cap > 0 && [1,2].includes(every))
  const days = new Map()
  for (const row of rows) {
    if (!markets.includes(row.market)) continue
    if (!days.has(row.date)) days.set(row.date, new Map())
    const day = days.get(row.date)
    const key = row.market + row.side
    assert(!day.has(key))
    day.set(key, row)
  }
  const full = [...days].filter(([,day]) => day.size === 20)
  assert(full.length, "No complete 20-show days")
  return games.map(game => {
    let played = 0, hits = 0, net = 0, stops = 0, worst = Infinity, turnover = 0
    for (const [date, day] of full) {
      let available = 0, daily = 0, state = { multiplier: 1, misses: 0 }
      for (const slot of schedule(date)) {
        if (slot.cutoff <= available) continue
        const row = day.get(slot.market + slot.side)
        const bet = ticket(row, game, state.multiplier)
        if (!bet) continue
        if (bet.total > cap) { stops++; break }
        const base = bet.total / state.multiplier
        state = settle(bet, row.actual, state.misses, every)
        available = slot.result
        played++
        if (state.gross) hits++
        daily += state.gross - bet.total
        turnover += bet.total
        if (base * state.multiplier > cap) {
          stops++
          break
        }
      }
      worst = Math.min(daily, worst)
      net += daily
    }
    return { game, days: full.length, played, hits, pass: (100 * hits / played).toFixed(1),
      stops, worst, turnover, net }
  })
}

if (require.main === module) {
  const [file, cap = "1200", every = "1"] = process.argv.slice(2)
  const rows = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line))
  console.table(replay(rows, Number(cap), Number(every)))
}
module.exports = { schedule, ticket, settle, replay, games }

