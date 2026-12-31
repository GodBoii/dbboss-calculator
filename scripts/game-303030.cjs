const assert = require("node:assert/strict")
const { schedule, settle, ticket } = require("./game-ladder.cjs")
const { RESULT_CHECK_TIMINGS } = require("../src/lib/market-schedule.ts")
const { buildPattiSlipsFromGroups, formatPattiSlip } = require("../src/lib/patti-slips.ts")

const multipliers = Object.freeze([1, 2, 4, 8])
const minute = 60_000

function slots(date) {
  const midnight = Date.parse(date + "T00:00:00+05:30")
  assert(Number.isFinite(midnight))
  return schedule(date).map(({ market, side }) => {
    const result = midnight + RESULT_CHECK_TIMINGS[market][side + "Minutes"] * minute
    return { date, market, side, result, sendAt: result - 20 * minute }
  }).sort((a, b) => a.sendAt - b.sendAt)
}

function validBase(amount) {
  return Number.isInteger(amount) && amount >= 120 && amount <= 4800 && amount % 120 === 0
}

function prepare(row, multiplier, base = 600) {
  assert(validBase(base))
  assert(multipliers.includes(multiplier))
  const slot = slots(row.date).find(s => s.market === row.market && s.side === row.side)
  assert(slot, "Market or side outside the selected schedule")
  const bet = ticket(row, "30+30+30", multiplier)
  for (const line of bet.lines) line.amount = line.amount * base / 600
  bet.total = base * multiplier
  // Rank before shuffling so the Game section's shuffle never crosses stake bands.
  const groups = bet.lines.map(({ kind, amount, picks }) => ({ kind, stake: amount, houses: [picks] }))
  const [slip] = buildPattiSlipsFromGroups(groups, 1)
  assert.equal(new Set(slip.lines.flatMap(l => l.panels)).size, 90)
  assert.equal(slip.total, base * multiplier)
  const text = formatPattiSlip(slip, slot.market, slot.side === "open" ? "Open" : "Close", slot.date)
  return { slot, text, bet, base }
}

function next(state, actual, limit = 4) {
  assert(Number.isInteger(limit) && limit >= 1 && limit <= multipliers.length)
  const misses = multipliers.indexOf(state.multiplier)
  assert(state.pending && (misses >= 0 || (state.stopped && state.pending.overlap)))
  const { bet, slot, base = 600 } = state.pending
  assert(validBase(base))
  assert.equal(bet.total, (state.pending.overlap ? 1 : state.multiplier) * base)
  const result = settle(bet, actual, state.stopped ? 0 : misses, 1, 10)
  const entry = { market: slot.market, side: slot.side, actual, stake: bet.total,
    gross: result.gross, net: result.net }
  const [pending = null, ...queue] = state.queue ?? []
  const stopped = !!state.stopped || result.misses >= limit
  return { date: slot.date, last: slot.result, multiplier: stopped ? 1 : result.multiplier, queue,
    stopMisses: stopped && !state.stopped ? result.misses : state.stopMisses,
    entries: [...(state.entries ?? []), entry], opening: state.opening ?? state.net,
    stopped, net: state.net + result.net, pending }
}

function eligible(state, slot) {
  const latest = state.queue?.at(-1) ?? state.pending
  if (state.partial || state.stopped || slot.date !== state.date) return false
  if (latest) return !!latest.slot && slot.sendAt > latest.slot.sendAt
  return slot.sendAt >= state.last
}

function due(state, now) {
  return slots(state.date).find(s => eligible(state,s) && now >= s.sendAt && now < s.sendAt + minute)
}

module.exports = { validBase, multipliers, slots, prepare, next, due, eligible }
