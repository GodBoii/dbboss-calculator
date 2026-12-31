const assert = require("node:assert/strict")
const { slots, prepare, next, due, eligible } = require("./game-303030.cjs")
const { indiaISODate } = require("../src/lib/india-time.ts")

const minute = 60000

// Wake before preparation and keep one-second precision through the full send minute.
function idleDelay(now, timetable, pending, pollAt = 0) {
  const next = timetable.find(slot => slot.sendAt + minute > now)
  const untilPrep = next ? next.sendAt - 90000 - now : Infinity
  const untilResult = pending ? Math.max(pending.slot.result, pollAt) - now : Infinity
  return Math.max(1000, Math.min(30000, untilPrep, untilResult))
}

function describe(state, base = 600) {
  if (!state) return "awaiting first slot"
  if (state.partial) return "paused, check partial delivery"
  if (state.stopped) return "stopped for " + state.date
  if (state.pending) return "pending " + [state.pending,...(state.queue ?? [])].map(p=>p.slot.market+" "+p.slot.side).join(", ") + " | overlap ₹" + base
  return "next ₹" + state.multiplier * base
}

async function reactToWinner(io, game, actual) {
  const index = game.bet.lines.findIndex(line => line.picks.includes(actual))
  const id = game.ids?.[index]
  assert(index >= 0 && id, "Missing winning block identifier")
  const expected = io.split(game.text, game.bet.total / (game.base ?? 600), game.base ?? 600)[index]
  const group = await io.target()
  const message = await io.getMessage(id)
  assert(message?.fromMe && message.to === group.id._serialized &&
    message.id._serialized === id && message.body === expected, "Winning block could not be verified")
  await message.react("❤️")
  io.log("Reacted to winning block", game.slot.market, game.slot.side, index + 1)
}

// One serialized loop. Only a verified result for an actually submitted game changes the stake.
function createRun(io) {
  let prepared
  let retryAt = 0
  let pollAt = 0
  let busy = false
  const audit = io.audit
  let timetable
  let calendarRetryAt = 0
  let awaitingResult
  async function tick() {
    const time = io.now()
    const date = indiaISODate(new Date(time))
    const newDay = timetable?.[0].date !== date
    if (newDay) timetable = slots(date)
    let state = io.load()
    awaitingResult = state?.pending
    const slot = timetable.find(s => time >= s.sendAt - 90000 && time < s.sendAt + minute)
    if (io.readCalendar && (newDay || (slot && !audit.isHoliday(slot)
      && time >= calendarRetryAt && !state?.stopped && !state?.partial))) {
      const board = await io.readCalendar()
      audit.recordHolidays(timetable, board, state)
      calendarRetryAt = slot && board.get(slot.market)?.date === date ? slot.sendAt + minute : time + 15000
    }
    const settings = () => io.settings?.() ?? { base: 600, limit: 4 }
    const blocked = () => settings().paused || settings().stopDate === date
    audit?.inspect(state, blocked())
    if (state?.partial) return
    while (state?.pending) {
      const { slot } = state.pending
      if (time < slot.result || time < pollAt) break
      pollAt = time + 30000
      let actual
      try {
        actual = await io.outcome(slot)
      } catch (error) {
        io.log("Result unavailable", slot.market, slot.side, error.message)
        break
      }
      if (!actual) break
      const game = state.pending
      state = next(state, actual, settings().limit)
      awaitingResult = state.pending
      io.save(state)
      // A reaction must never delay the next send or replay a settled game.
      if (io.getMessage && state.entries.at(-1).gross > 0) {
        reactToWinner(io, game, actual).catch(error =>
          io.log("Winning reaction failed", slot.market, slot.side, error.message))
      }
      audit?.event(slot,"settled",{actual})
      io.log("Settled", slot.market, slot.side, actual, describe(state))
      pollAt = 0
    }
    if (state?.pending && state.date !== date) return
    if (!state || state.date < date) {
      state = { date, last: 0, multiplier: 1, net: 0, stopped: false, pending: null }
      io.save(state)
    }
    if (state.date !== date || state.stopped || blocked() || time < retryAt) return
    if (!slot || !eligible(state, slot) || audit?.isHoliday?.(slot)) return
    const factor = state.pending ? 1 : state.multiplier
    if (prepared?.slot.sendAt !== slot.sendAt) {
      retryAt = time + 15000
      audit?.event(slot,"preparing")
      try {
        const row = await io.forecast(slot)
        if (!row) {
          audit?.event(slot,"retry",{reason:"no verified forecast"})
          io.log("No verified forecast", slot.market, slot.side)
          return
        }
        assert(row.market === slot.market && row.side === slot.side && row.date === slot.date)
        prepared = { row, slot }
        audit?.event(slot,"ready",{reason:""})
      } catch (error) {
        audit?.event(slot,"retry",{reason:"forecast: " + error.message.slice(0,120)})
        throw error
      }
      retryAt = 0
    }
    if (due(state, io.now())?.sendAt !== slot.sendAt) return
    const target = await io.target()
    if (blocked() || due(state, io.now())?.sendAt !== slot.sendAt) return
    const { base } = settings()
    const game = prepare(prepared.row, factor, base)
    const messages = io.split(game.text, factor, base)
    assert.equal(messages.length, 3)
    const pending = { ...game, ids: [], overlap: !!state.pending }
    const acks = []
    const updated = state.pending
      ? { ...state, queue: [...(state.queue ?? []), pending] }
      : { ...state, pending }
    const sending = { ...updated, partial: true }
    io.save(sending)
    for (const message of messages) {
      assert(io.now() < slot.sendAt + minute, "Delivery window elapsed")
      const result = await target.sendMessage(message)
      assert(result?.id?._serialized && result.ack !== -1, "Unconfirmed block")
      assert(!pending.ids.includes(result.id._serialized), "Duplicate message identifier")
      acks.push(result.ack)
      pending.ids.push(result.id._serialized)
      io.save(sending)
    }
    io.save(updated)
    awaitingResult = updated.pending
    audit?.submitted(slot, pending.ids, acks, pending)
    io.log("Sent three V2 test blocks", slot.market, slot.side, pending.bet.total)
    prepared = undefined
  }
  return async () => {
    if (busy) return
    busy = true
    try {
      await tick()
      return idleDelay(io.now(), timetable, awaitingResult, pollAt)
    } finally { busy = false }
  }
}

module.exports = { createRun, describe, idleDelay }
