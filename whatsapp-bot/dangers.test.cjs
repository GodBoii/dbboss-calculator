const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { createDangers, day } = require("./dangers.cjs")
const { parseSlip, settle, markets } = require("./dangers-slips.cjs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { ANALYSIS_MARKET_URLS } = require(root + "/src/lib/analysis-markets.ts")

test("all chart markets, both sides and every shorthand", () => {
  assert.deepEqual(Object.keys(markets).sort(), Object.keys(ANALYSIS_MARKET_URLS).sort())
  for (const [market, names] of Object.entries(markets)) {
    for (const side of ["open", "close"]) {
      for (const label of [market + " " + side, ...names.split(" ").map(n => n.toUpperCase() + side[0])]) {
        assert.deepEqual(parseSlip(label + "\n123-50").draws, [{ market, side }], label)
      }
    }
  }
})

test("two markets, wrapped panels, edited total and separate total", () => {
  const slip = parseSlip("177-233-266-\n277-50\nT400\nKnc rnc")
  assert.equal(slip.sale, 400)
  assert.deepEqual(slip.draws.map(d => d.market), ["Kalyan Night", "Rajdhani Night"])
  assert.equal(parseSlip("244-366-50\nT\nMnc").sale, 100)
  assert.equal(parseSlip("1700"), null)
  assert.equal(parseSlip("K"), null)
  assert.equal(parseSlip("MBC 244//366 - ₹5 se 2 pana").sale, 10)
  for (const body of ["244-50 unknown","MNC 244-50 T100","111-50 RNC","MBO 123-0","123-50 KNC RNC xyz"])
    assert.throws(() => parseSlip(body), body)
})

test("handwritten ledgers and forwarded reports never become new games", () => {
  assert.equal(parseSlip("Ko 400 P 900\nKc 100 P noooo\n////\nTo 500 P 900\n  50\n////\nDEN 450"), null)
  assert.equal(parseSlip("Sale -> 500\nPayment -> 900\ncc -> 50\nYene -> 450"), null)
})

test("count repeated stakes, 10% CC, no result is never a miss", async () => {
  const slips = ["123-10 MBO", "123-5 MBO", "244-5 MBC"].map(parseSlip)
  assert.equal(await settle(slips, "day", async d => d.side === "open" ? "123" : "244"),
    "Sale -> 20\nPayment -> 3750\ncc -> 2\nYene -> 3732")
  assert.equal(await settle(slips, "day", async () => "999"), "Sale -> 20\nPayment -> 0\ncc -> 2\nDene -> 18")
  await assert.rejects(settle(slips, "day", async () => null), /Waiting/)
})

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dangers-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  let time = Date.parse("2027-01-02T00:00:00+05:30")
  const source = "1@g.us", destination = "2@g.us", sent = [], history = []
  const target = { isGroup: true, id: { _serialized: destination }, name: "Dangers Hishob",
    sendMessage: async text => { sent.push(text); return { id: { _serialized: "a" }, ack: 1 } } }
  const input = { isGroup: true, id: { _serialized: source }, name: "Dangers 🥶", fetchMessages: async () => history }
  const client = { getChatById: async id => id === source ? input : target }
  const boot = () => createDangers({ client, source, destination, dir, now: () => time, outcome: async d => {
    assert.equal(d.date, "2027-01-01")
    return "123"
  } })
  const msg = id => ({ from: source, id: { _serialized: id }, timestamp: time / 1000, body: "123-10 MBC" })
  return { boot, msg, history, sent, target, advance: () => { time += 1200000 } }
}

test("midnight, no K, edits, deletion, restart, offline recovery, only one destination", async t => {
  const { boot, msg, history, sent, advance } = setup(t)
  const bot = boot()
  bot.receive(msg("1"))
  bot.receive(msg("1"), "123-20 MBC")
  bot.receive(msg("2"))
  bot.receive(msg("2"), null)
  bot.receive({ ...msg("3"), from: "2@g.us" })
  history.push(msg("4"))
  assert.equal(day(msg("4").timestamp * 1000), "2027-01-01")
  await bot.check()
  assert.deepEqual(sent, [])
  advance()
  await boot().check()
  await boot().check()
  assert.deepEqual(sent, ["Sale -> 30\nPayment -> 4500\ncc -> 3\nYene -> 4473"])
})

test("name mismatch stops test, synthetic report uses production calculation once", async t => {
  const { boot, sent, target } = setup(t)
  target.name = "Dangers 🥶"
  await assert.rejects(boot().control("dangers-test"), /verification/)
  target.name = "Dangers Hishob"
  await boot().control("dangers-test")
  await assert.rejects(boot().control("dangers-test"), /already attempted/)
  assert.deepEqual(sent, ["*TEST ONLY • Sample Hishob*\nSale -> 10000\nPayment -> 15000\ncc -> 1000\nYene -> 6000"])
})

test("unknown games block settlement and uncertain sends are never replayed", async t => {
  const { boot, msg, target, advance } = setup(t)
  const bot = boot()
  bot.receive(msg("1"))
  bot.receive(msg("2"), "123-10 Unknown")
  advance()
  await assert.rejects(bot.check(), /Unknown market/)
  bot.receive(msg("2"), null)
  let attempts = 0
  target.sendMessage = async () => { attempts++; throw Error("offline") }
  await assert.rejects(bot.check(), /offline/)
  await boot().check()
  assert.equal(attempts, 1)
})

test("admin commands only in destination, no replay or game controls", async t => {
  const { boot, msg, sent, target } = setup(t)
  target.participants = [{ id: { _serialized: "admin" }, isAdmin: true }]
  const bot = boot()
  await bot.check()
  bot.receive(msg("bet"))
  const request = { ...msg("help"), type: "chat", body: "/help", author: "admin", from: "2@g.us" }
  await bot.command({ ...request, from: "1@g.us" })
  await bot.command({ ...request, author: "guest" })
  await bot.command({ ...request, isForwarded: true })
  await bot.command({ ...request, body: "enable" })
  assert.equal(sent.length, 0)
  await bot.command(request)
  await bot.command(request)
  assert.equal(sent.length, 1)
  assert.match(sent[0], /hishob week/)
  for (const body of ["!markets", "status", "aajcha hishob", "hishob month", "hishob week", "settings"])
    await bot.command({ ...request, body, id: { _serialized: body } })
  assert.equal(sent[1].split("\n").length, 14)
  assert.match(sent[2], /1 slips • Sale 10/)
  for (const report of sent.slice(3, 6)) assert.match(report, /Yene -> 1491/)
  assert.match(sent[6], /00:20/)
})
