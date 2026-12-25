const test = require("node:test")
const assert = require("node:assert/strict")
const root = require("node:fs").existsSync("/model/scripts") ? "/model" : ".."
const { createRun } = require(root + "/scripts/run-303030.cjs")
const { slots } = require(root + "/scripts/game-303030.cjs")
const { ALL_PANELS: panels } = require(root + "/src/lib/predictor/panel-utils.ts")
const { splitSlip } = require("./test-message.cjs")

const day = slots("2026-12-25")
function simulation() {
  let stored
  const messages = []
  const io = {
    now: () => day[0].sendAt,
    load: () => structuredClone(stored),
    save: s => { stored = structuredClone(s) },
    log: () => {},
    outcome: async () => "000",
    forecast: async slot => ({ ...slot, panels, suttas: [0,1,2,3,4,5,6,7,8,9], present: [1,2],
      absent: [3,4], dp: panels.filter(p => new Set(p).size === 2).slice(0,20) }),
    split: splitSlip,
    target: async () => ({ sendMessage: async text => {
      messages.push(text)
      return { id: { _serialized: String(messages.length) } }
    }}),
  }
  return { io, messages, at: ms => { io.now = () => ms } }
}

test("all 20 slots repeat the market, side and date with no extra labels at either stake", async () => {
  for (const slot of day) {
    for (const multiplier of [1, 2]) {
      const { io, at, messages } = simulation()
      io.save({ date: slot.date, last: 0, multiplier, net: 0, pending: null })
      at(slot.sendAt)
      await createRun(io)()
      const heading = slot.market + (slot.side === "open" ? " Open" : " Close") + "\n" + slot.date
      const lines = io.load().pending.text.split("\n\n")
      assert.equal(messages.length, 3)
      messages.forEach((text, i) => {
        assert.doesNotMatch(text, /Dummy|Block/)
        assert.equal(text, heading + "\n\n" + lines[i+1] +
          (i === 2 ? "\n\nTotal - ₹" + (600 * multiplier) : ""))
      })
    }
  }
})

test("prepare early, send three once, resume after restart, two misses stop until next IST day", async () => {
  const { io, messages, at } = simulation()
  const tick = createRun(io)
  at(day[0].sendAt - 90000)
  await tick()
  assert.equal(messages.length,0)
  at(day[0].sendAt)
  await tick()
  await tick()
  assert.equal(messages.length,3)
  assert.match(messages[2], /Total - ₹600$/)
  const restart = createRun(io)
  await restart()
  at(day[1].sendAt)
  await restart()
  assert.equal(messages.length,6)
  assert.match(messages[5], /Total - ₹1200$/)
  for (const slot of day.slice(2)) {
    at(slot.sendAt)
    await restart()
  }
  assert.equal(messages.length,6)
  assert.equal(io.load().stopped,true)
  assert.equal(io.load().net,-1620)
  at(day[0].sendAt + 86400000)
  await restart()
  assert.match(messages[8],/Total - ₹600$/)
})

test("missing results wait, hit resets even when remaining net is negative", async () => {
  const { io, messages, at } = simulation()
  const tick = createRun(io)
  await tick()
  at(day[1].sendAt)
  await tick()
  io.outcome = async () => null
  at(day[2].sendAt)
  await tick()
  assert.equal(messages.length,6)
  io.outcome = async () => io.load().pending.bet.lines[1].picks[0]
  at(day[3].sendAt)
  await tick()
  assert.equal(io.load().net,-120)
  assert.match(messages[8],/Total - ₹600$/)
})

test("a partial delivery persists a pause across restarts", async () => {
  const { io, at } = simulation()
  let calls = 0
  io.target = async () => ({ sendMessage: async () => {
    if (++calls === 2) throw Error("offline")
    return { id: { _serialized: "one" } }
  }})
  await assert.rejects(createRun(io)(),/offline/)
  at(day[1].sendAt)
  await createRun(io)()
  assert.equal(calls,2)
  assert.equal(io.load().partial,true)
})

test("a forecast arriving late cannot send", async () => {
  const { io, at, messages } = simulation()
  const forecast = io.forecast
  io.forecast = slot => { at(slot.sendAt + 60000); return forecast(slot) }
  await createRun(io)()
  assert.equal(messages.length,0)
})

test("Main Bazar close resolves after midnight against the original date", async () => {
  const { io, at } = simulation()
  const tick = createRun(io)
  at(day.at(-1).sendAt)
  await tick()
  at(day.at(-1).result - 1)
  await tick()
  assert.equal(io.load().date,"2026-12-25")
  io.outcome = async slot => { assert.equal(slot.date,"2026-12-25"); return "000" }
  at(day.at(-1).result)
  await tick()
  assert.equal(io.load().date,"2026-12-26")
  assert.equal(io.load().multiplier,1)
})
