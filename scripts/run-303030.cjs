const assert = require("node:assert/strict")
const { slots, prepare, next, due } = require("./game-303030.cjs")
const { indiaISODate } = require("../src/lib/india-time.ts")

const minute = 60000

function describe(state) {
  if (!state) return "awaiting first slot"
  if (state.partial) return "paused, check partial delivery"
  if (state.stopped) return "stopped for " + state.date
  if (state.pending) return "pending " + state.pending.slot.market + " " + state.pending.slot.side
  return "next ₹" + state.multiplier * 600
}

// One serialized loop. Only a verified result for an actually submitted game changes the stake.
function createRun(io) {
  let prepared
  let retryAt = 0
  return async function tick() {
    const time = io.now()
    const date = indiaISODate(new Date(time))
    let state = io.load()
    if (state?.partial) return
    if (state?.pending) {
      const { slot } = state.pending
      if (time < slot.result || time < retryAt) return
      retryAt = time + 30000
      const actual = await io.outcome(slot)
      if (!actual) return
      state = next(state, actual)
      io.save(state)
      io.log("Settled", slot.market, slot.side, actual, describe(state))
      retryAt = 0
    }
    if (!state || state.date < date) {
      state = { date, last: 0, multiplier: 1, net: 0, stopped: false, pending: null }
      io.save(state)
    }
    if (state.date !== date || state.stopped || time < retryAt) return
    const slot = slots(date).find(s => s.sendAt >= state.last && time >= s.sendAt - 90000 && time < s.sendAt + minute)
    if (!slot) return
    if (prepared?.slot.sendAt !== slot.sendAt) {
      retryAt = time + 15000
      const row = await io.forecast(slot)
      if (!row) {
        io.log("No verified forecast", slot.market, slot.side)
        return
      }
      assert(row.market === slot.market && row.side === slot.side && row.date === slot.date)
      prepared = prepare(row, state.multiplier)
      retryAt = 0
    }
    if (due(state, io.now())?.sendAt !== slot.sendAt) return
    const messages = io.split(prepared.text, state.multiplier)
    assert.equal(messages.length, 3)
    const target = await io.target()
    if (due(state, io.now())?.sendAt !== slot.sendAt) return
    const pending = { ...prepared, ids: [] }
    const sending = { ...state, partial: true, pending }
    io.save(sending)
    for (const message of messages) {
      assert(io.now() < slot.sendAt + minute, "Delivery window elapsed")
      const result = await target.sendMessage(message)
      assert(result?.id?._serialized && result.ack !== -1, "Unconfirmed block")
      pending.ids.push(result.id._serialized)
      io.save(sending)
    }
    io.save({ ...state, pending })
    io.log("Sent three V2 test blocks", slot.market, slot.side, pending.bet.total)
    prepared = undefined
  }
}

module.exports = { createRun, describe }
