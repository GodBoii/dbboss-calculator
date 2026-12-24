const test = require("node:test")
const assert = require("node:assert/strict")
const { games, schedule, ticket, settle, eligiblePanels, baseStake } = require("./game-ladder.cjs")
const { advance } = require("./game-whatsapp.cjs")
const { ALL_PANELS: panels } = require("../src/lib/predictor/panel-utils.ts")
const date = "2026-12-09"
const slots = schedule(date)
const row = { ...slots[0], suttas: [0,4,1,9,2,6,3,5,7,8], present: [1,3], absent: [6,0],
  panels, dp: panels.filter(p => new Set(p).size === 2).slice(0,20) }

test("20 shows, no Madhur or Supreme, only unique SP/DP in units of five", () => {
  assert.equal(slots.length, 20)
  assert(!slots.some(s => /Madhur|Supreme/.test(s.market)))
  for (const game of games) {
    const bet = ticket(row, game, 2)
    if (!bet) continue
    const all = bet.lines.flatMap(l => l.picks)
    assert.equal(new Set(all).size, all.length)
    assert.equal(bet.total, 2 * baseStake(game))
    assert.equal(bet.total, bet.lines.reduce((sum,l) => sum + l.picks.length * l.amount, 0))
    for (const l of bet.lines) {
      assert(l.picks.every(p => new Set(p).size === ({ SP: 3, DP: 2 })[l.kind]))
      assert.equal(l.amount % 10, 0)
    }
  }
})

test("archive cut 60, common 13, six houses reproduce the exact 22 SP", () => {
  const sp = eligiblePanels(row, "both6").filter(p => new Set(p).size === 3)
  assert.deepEqual(sp.sort(), "123 127 128 129 135 137 138 145 147 149 158 178 234 235 237 239 345 347 349 358 379 389".split(" "))
})

test("hit resets and pays the matching tier, missing results cannot trigger increases", () => {
  const bet = ticket(row, "20sp20dp")
  assert.equal(bet.total, 300)
  for (const line of bet.lines) {
    assert.deepEqual(settle(bet, line.picks[0], 2, 1), { gross: 1500, net: 1230, misses: 0, multiplier: 1 })
  }
  assert.equal(settle(bet, "000", 0, 1).net, -270)
  assert.equal(settle(bet, "000", 0, 1, 8).net, -276)
  assert.throws(() => settle(bet, null, 0, 1))
  assert.equal(settle(bet, "000", 0, 2).multiplier, 1)
  assert.equal(settle(bet, "000", 1, 2).multiplier, 2)
})

function simulation() {
  const state = { date, game: "20sp20dp", cap: 1200, every: 1, multiplier: 1, misses: 0, last: 0 }
  const sent = []
  const io = { now: () => slots[0].cutoff - 60000, send: text => sent.push(text),
    save: () => {}, outcome: () => "000", forecast: slot => ({ ...row, ...slot }) }
  return { state, sent, io }
}

test("one pending message, no duplicates, stop after 300, 600, 1200", async () => {
  const { state, sent, io } = simulation()
  for (const slot of slots) {
    io.now = () => slot.cutoff - 60000
    await advance(state, io)
    await advance(state, io)
  }
  assert.deepEqual(sent.map(s => s.split("Total ₹")[1]), ["300","600","1200"])
})

test("uncertain delivery and pending data both block a new post", async () => {
  const { state, sent, io } = simulation()
  await advance(state, io)
  io.now = () => slots[1].cutoff - 60000
  io.outcome = () => null
  await advance(state, io)
  assert.equal(sent.length, 1)
  io.outcome = () => "000"
  io.send = () => { throw Error("offline") }
  await assert.rejects(advance(state, io), /offline/)
  await assert.rejects(advance(state, io), /Unconfirmed/)
})
