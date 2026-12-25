const assert = require("node:assert/strict")
const { slots, prepare, next, due, eligible } = require("./game-303030.cjs")
const { indiaISODate } = require("../src/lib/india-time.ts")

const minute = 60000

function describe(state) {
  if (!state) return "awaiting first slot"
  if (state.partial) return "paused, check partial delivery"
  if (state.stopped) return "stopped for " + state.date
  if (state.pending) return "pending " + [state.pending,...(state.queue ?? [])].map(p=>p.slot.market+" "+p.slot.side).join(", ") + " | overlap ₹600"
  return "next ₹" + state.multiplier * 600
}

// One serialized loop. Only a verified result for an actually submitted game changes the stake.
function createRun(io) {
  let prepared
  let retryAt = 0
  let pollAt = 0
  let busy = false
  const audit = io.audit
  async function tick() {
    const time = io.now()
    const date = indiaISODate(new Date(time))
    let state = io.load()
    audit?.inspect(state)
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
      state = next(state, actual)
      io.save(state)
      audit?.event(slot,"settled",{actual})
      io.log("Settled", slot.market, slot.side, actual, describe(state))
      pollAt = 0
    }
    if (state?.pending && state.date !== date) return
    if (!state || state.date < date) {
      state = { date, last: 0, multiplier: 1, net: 0, stopped: false, pending: null }
      io.save(state)
    }
    if (state.date !== date || state.stopped || time < retryAt) return
    const slot = slots(date).find(s => eligible(state,s) && time >= s.sendAt - 90000 && time < s.sendAt + minute)
    if (!slot) return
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
    const game = prepare(prepared.row, factor)
    const messages = io.split(game.text, factor)
    assert.equal(messages.length, 3)
    const target = await io.target()
    if (due(state, io.now())?.sendAt !== slot.sendAt) return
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
    audit?.submitted(slot, pending.ids, acks, pending)
    io.log("Sent three V2 test blocks", slot.market, slot.side, pending.bet.total)
    prepared = undefined
  }
  return async () => {
    if (busy) return
    busy = true
    try { await tick() } finally { busy = false }
  }
}

module.exports = { createRun, describe }
