const assert = require("node:assert/strict")
const fs = require("node:fs")
require("../research/dp_panel_v3/ts-loader.cjs")
const { MARKET_TIMINGS, RESULT_CHECK_TIMINGS } = require("../src/lib/market-schedule.ts")
const { calculateSutta, canonicalPanel } = require("../src/lib/predictor/panel-utils.ts")

const markets = ["Sridevi", "Time Bazar", "Milan Day", "Rajdhani Day", "Kalyan",
  "Sridevi Night", "Milan Night", "Rajdhani Night", "Kalyan Night", "Main Bazar"]
const layouts = {
  "40sp20dp": [[[40,10]], [[20,5]]],
  "30sp30dp": [[[30,5]], [[30,5]]],
  "30+30+30": [[[30,10],[30,5]], [[30,5]]],
  "20sp20dp": [[[20,10]], [[20,5]]],
  sp22: [[[22,10]], []],
  A: [[[20,20],[20,10],[20,5]], []],
  B: [[[10,35],[15,15],[15,5]], [[5,20],[5,10],[5,5]]],
  C: [[[12,20],[12,10],[12,5]], []],
  D: [[[15,45],[20,15],[25,5]], [[5,25],[5,10],[10,5]]],
  present2: [[[15,15]], [[15,5]]],
}
const games = [...Object.keys(layouts), "present4", "family6", "common4cut6"]
for (const n of [5, 6, 7]) games.push("avoid" + n, "include" + n, "both" + n)

function bands(game) {
  assert(games.includes(game))
  return layouts[game] ?? [[[20,10]], [[10,5]]]
}

function baseStake(game) {
  return bands(game).flat().reduce((sum,[count, amount]) => sum + count * amount, 0)
}
function schedule(date) {
  const midnight = Date.parse(date + "T00:00:00+05:30")
  return markets.flatMap(market => ["open", "close"].map(side => {
    const key = side + "Minutes"
    const times = [MARKET_TIMINGS, RESULT_CHECK_TIMINGS].map(t => t[market][key])
    return { market, side, date, cutoff: midnight + (Math.min(...times) - 10) * 60000,
      result: midnight + Math.max(...times) * 60000 }
  })).sort((a, b) => a.cutoff - b.cutoff)
}

function eligiblePanels(row, game) {
  const { panels, suttas, present, absent } = row
  if (Object.hasOwn(layouts, game) && game !== "present2") return panels
  const houses = suttas.slice(0, Number(game.at(-1)))
  const cut = /^(avoid|both|common4cut)/.test(game)
  const digits = [...present]
  if (game === "present4" || game === "common4cut6") {
    const sample = panels.slice(0, 40)
    const count = d => sample.filter(p => p.includes(d)).length
    digits.push(...suttas.filter(d => !digits.includes(d) && (!cut || !absent.includes(d)))
      .sort((a,b) => count(b) - count(a)).slice(0, 2))
  }
  return panels.filter(p => {
    const sum = calculateSutta(p)
    if (!game.startsWith("present") && !houses.includes(sum)) return false
    if (game === "family6") return p.includes(sum) || p.includes((sum + 5) % 10)
    if (cut && absent.some(d => p.includes(d))) return false
    return game.startsWith("avoid") || digits.some(d => p.includes(d))
  })
}
function ticket(row, game, multiplier = 1) {
  assert(games.includes(game) && markets.includes(row.market))
  const { panels, suttas, present, absent } = row
  for (const [digits, length] of [[suttas, 10], [present, 2], [absent, 2]]) {
    assert(digits.length === length && new Set(digits).size === length &&
      digits.every(d => Number.isInteger(d) && d >= 0 && d <= 9))
  }
  assert(Number.isSafeInteger(multiplier) && multiplier >= 1 && Number.isInteger(Math.log2(multiplier)))
  assert(new Set(panels).size === 220 && panels.length === 220 && panels.every(p => canonicalPanel(p) === p))
  const { dp } = row
  assert(dp.length === 20 && new Set(dp).size === 20 && dp.every(p => panels.includes(p) && new Set(p).size === 2))
  const eligible = new Set(eligiblePanels(row, game))
  const lines = []
  const [spBands, dpBands] = bands(game)
  function add(kind, ranked, tiers) {
    let offset = 0
    for (const [count, amount] of tiers) {
      const picks = ranked.slice(offset, offset + count)
      if (picks.length !== count) return false
      lines.push({ kind, picks, amount: amount * multiplier })
      offset += count
    }
    return true
  }
  const singles = [...eligible].filter(p => new Set(p).size === 3)
  const doubles = [...new Set([...dp, ...panels])].filter(p => eligible.has(p) && new Set(p).size === 2)
  if (!add("SP", singles, spBands) || !add("DP", doubles, dpBands)) return null
  const total = baseStake(game) * multiplier
  assert(Number.isSafeInteger(total))
  return { lines, total }
}

function settle(bet, actual, misses, every, cc = 10) {
  assert(typeof actual === "string" && canonicalPanel(actual) === actual)
  assert([1,2].includes(every) && [0,8,10].includes(cc) && Number.isInteger(misses) && misses >= 0)
  const winner = bet.lines.find(l => l.picks.includes(actual))
  const gross = winner ? winner.amount * ({ SP: 150, DP: 300 })[winner.kind] : 0
  const next = winner ? 0 : misses + 1
  return { gross, net: gross - bet.total * (100 - cc) / 100, misses: next, multiplier: 2 ** Math.floor(next / every) }
}
function replay(rows, cap, every, cc = 10) {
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
  return games.filter(game => baseStake(game) <= cap).map(game => {
    let eligible = 0, matches = 0
    for (const [, day] of full) {
      for (const row of day.values()) {
        const bet = ticket(row, game)
        if (!bet) continue
        eligible++
        if (settle(bet, row.actual, 0, every, cc).gross) matches++
      }
    }
    let positiveDays = 0, played = 0, hits = 0, net = 0, stops = 0, worst = Infinity, turnover = 0
    for (const [date, day] of full) {
      let available = 0, daily = 0, state = { multiplier: 1, misses: 0 }
      for (const slot of schedule(date)) {
        if (slot.cutoff <= available) continue
        const row = day.get(slot.market + slot.side)
        const bet = ticket(row, game, state.multiplier)
        if (!bet) continue
        if (bet.total > cap) { stops++; break }
        const base = bet.total / state.multiplier
        state = settle(bet, row.actual, state.misses, every, cc)
        available = slot.result
        played++
        if (state.gross) hits++
        daily += state.net
        turnover += bet.total
        if (base * state.multiplier > cap) {
          stops++
          break
        }
      }
      worst = Math.min(daily, worst)
      if (daily > 0) positiveDays++
      net += daily
    }
    return { game, base: baseStake(game), days: full.length, eligible, matches,
      coverage: eligible ? (100 * matches / eligible).toFixed(1) : null,
      played, hits, pass: played ? (100 * hits / played).toFixed(1) : null,
      stops, positiveDays, worst: +worst.toFixed(2), turnover, net: +net.toFixed(2) }
  })
}

if (require.main === module) {
  const [file, cap = "1200", every = "1", cc = "10"] = process.argv.slice(2)
  const rows = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line))
  console.table(replay(rows, Number(cap), Number(every), Number(cc)))
}
module.exports = { schedule, ticket, settle, replay, games, eligiblePanels, baseStake }

