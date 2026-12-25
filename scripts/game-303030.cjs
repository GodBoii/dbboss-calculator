const assert = require("node:assert/strict")
const { schedule, settle, ticket } = require("./game-ladder.cjs")
const { RESULT_CHECK_TIMINGS } = require("../src/lib/market-schedule.ts")
const { buildPattiSlipsFromGroups, formatPattiSlip } = require("../src/lib/patti-slips.ts")

const minute = 60_000

function slots(date) {
  const midnight = Date.parse(date + "T00:00:00+05:30")
  assert(Number.isFinite(midnight))
  return schedule(date).map(({ market, side }) => {
    const result = midnight + RESULT_CHECK_TIMINGS[market][side + "Minutes"] * minute
    return { date, market, side, result, sendAt: result - 20 * minute }
  }).sort((a, b) => a.sendAt - b.sendAt)
}

function prepare(row, multiplier) {
  assert([1, 2].includes(multiplier))
  const slot = slots(row.date).find(s => s.market === row.market && s.side === row.side)
  assert(slot, "Market or side outside the selected schedule")
  const bet = ticket(row, "30+30+30", multiplier)
  // Rank before shuffling so the Game section's shuffle never crosses stake bands.
  const groups = bet.lines.map(({ kind, amount, picks }) => ({ kind, stake: amount, houses: [picks] }))
  const [slip] = buildPattiSlipsFromGroups(groups, 1)
  assert.equal(new Set(slip.lines.flatMap(l => l.panels)).size, 90)
  assert.equal(slip.total, 600 * multiplier)
  const text = formatPattiSlip(slip, slot.market, slot.side === "open" ? "Open" : "Close", slot.date)
  return { slot, text, bet }
}

function next(state, actual) {
  assert(state.pending && ([1,2].includes(state.multiplier) || state.stopped))
  const { bet, slot } = state.pending
  assert.equal(bet.total, (state.pending.overlap ? 1 : state.multiplier) * 600)
  const result = settle(bet, actual, state.multiplier === 1 ? 0 : 1, 1, 10)
  const entry = { market: slot.market, side: slot.side, actual, stake: bet.total,
    gross: result.gross, net: result.net }
  const [pending = null, ...queue] = state.queue ?? []
  return { date: slot.date, last: slot.result, multiplier: result.multiplier, queue,
    entries: [...(state.entries ?? []), entry], opening: state.opening ?? state.net,
    stopped: !!state.stopped || result.multiplier > 2, net: state.net + result.net, pending }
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

module.exports = { slots, prepare, next, due, eligible }
