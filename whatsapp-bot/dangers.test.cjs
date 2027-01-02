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
  const target = { isGroup: true, id: { _serialized: destination }, name: "all grp Hishob",
    sendMessage: async text => { sent.push(text); return { id: { _serialized: "a" }, ack: 1 } } }
  const input = { isGroup: true, id: { _serialized: source }, name: "Dangers 🥶", fetchMessages: async () => history }
  const additional = ["3@g.us", "4@g.us", "5@g.us"]
  const names = ["Rahul 90/10 Dolphin", "🇲🇰 NNNNN YYYYY 🇲🇰", "🕉️Punting fm cutting🕉️"]
  const client = { getChatById: async id => id === source ? input : id === destination ? target :
    { isGroup: true, id: { _serialized: id }, name: names[additional.indexOf(id)], fetchMessages: async () => [] } }
  const boot = (result = "123") => createDangers({ client, source, additional, operators: ["7@lid", "8@c.us"], destination, dir, now: () => time, outcome: async d => {
    assert.equal(d.date, "2027-01-01")
    return result
  } })
  const msg = id => ({ from: source, author: "7@lid", id: { _serialized: id }, timestamp: time / 1000, body: "123-10 MBC" })
  return { dir, boot, msg, history, sent, target, advance: () => { time += 1200000 } }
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
  assert.equal(sent.length, 2)
  assert.ok(sent[0].endsWith("Sale -> 30\nPayment -> 4500\ncc -> 3\nYene -> 4473"))
  assert.match(sent[1], /Group-wise/)
})

test("name mismatch stops test, synthetic report uses production calculation once", async t => {
  const { boot, sent, target } = setup(t)
  target.name = "Dangers 🥶"
  await assert.rejects(boot().control("dangers-test"), /verification/)
  target.name = "all grp Hishob"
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
  await assert.rejects(bot.check(), /Dangers .*00:00 IST/)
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
  for (const report of sent.slice(3, 9)) assert.match(report, /Yene -> 1491/)
  assert.match(sent[9], /00:20/)
})

test("aggregate distinct forwarded Operator slips and ignore unrelated authors and quoted acknowledgements", async t => {
  const { boot, msg, sent, advance } = setup(t)
  const bot = boot()
  for (const from of ["1@g.us","3@g.us","4@g.us","5@g.us"]) {
    bot.receive({ ...msg("one"), from, author: "8@c.us", isForwarded: true })
    bot.receive({ ...msg("two"), from, author: "9@lid", notifyName: "Operator" })
    bot.receive({ ...msg("three"), from, body: "Ok", hasQuotedMsg: true })
    bot.receive({ ...msg("four"), from, body: "3500 baki den" })
    assert.ok(bot.reserved(from))
  }
  advance()
  await bot.check()
  assert.equal(sent.length, 2)
  assert.ok(sent[0].endsWith("Sale -> 40\nPayment -> 6000\ncc -> 4\nYene -> 5964"))
  assert.match(sent[1], /Group-wise/)
})

test("group formats, dated panels, market inference and common picks", async () => {
  const time = Date.parse("2027-01-02T12:59:00+05:30") / 1000
  for (const [body, sale] of [
    ["Time\nSP\n1\n2\n3=40\n======\n1440rs\nDP\n1\n2\n3=20\n=====\n540",1980],
    ["Sdc 20 rs\nDP\n3\n4=\n5\n===\n540",540],
    ["श्री देवी 4/5==1000 5coman 100sp 50dp",6500],
    ["टाईम 7coman 100sp 50dp",4500],
    ["238/244/129=100 Family 238/244=40 0/3=800 Time",2380],
    ["Tno 146/50",50], ["Time 570/100",100],
    ["Time bazar open Sp 6,7,8,9,0 = 10₹",600],
    ["Sdo Fm 245 - 129 - 80rs 7 - 0 DP 37rs Patte 65 rs 169,160,237,238,247,249,257,250,267,278,- Total 2596/",2596],
    ["Kalyan Night Open 2027-01-01 _177-778_ - ₹30 se 2 pana Total - ₹60",60],
    ["Milan Day Open 133-166--35 177-233-50",170],
    ["Kalyan night SPDP 6=40 8=40 1=20 3=20 ======== 2520rs",2520],
  ]) assert.equal(parseSlip(body,body.startsWith("श्री") ? time-2400 : time).sale, sale, body)
  assert.equal(parseSlip("श्री देवी 123/50",time-2400).draws[0].side, "close")
  assert.equal(parseSlip("Time 123/50",time).draws[0].side, "open")
  assert.throws(() => parseSlip("Time SP 1 2 3=40 === 1441",time))
  const slip = parseSlip("Time 238/244/129=100 Family 238/244=40 0/3=800",time)
  assert.match(await settle([slip],"day",async () => "238"), /Payment -> 28200/)
  for (const s of ["Pay 272250","47140-39000\n4714\n3426 den","T=2380","LIVE RESULT SRIDEVI DAY 238-31-470"])
    assert.equal(parseSlip(s,time),null)
})

test("Operator can replay another sender's game on a new side, once per reply", async t => {
  const { boot, msg, sent, advance } = setup(t)
  const bot = boot()
  const quote = { ...msg("q"), author: "99@lid", body: "Sdo 123, 124 25 rs Total 50 rs" }
  const reply = { ...msg("r"), body: "Sdc kara hyala", hasQuotedMsg: true, getQuotedMessage: async () => quote }
  bot.receive(quote)
  await bot.receive(reply)
  await bot.receive(reply)
  await bot.receive({ ...reply, ...msg("r2"), body: "Sdc kra hyla" })
  await bot.receive({ ...reply, ...msg("r3"), body: "K" })
  advance()
  await boot().check()
  assert.equal(sent.length, 2)
  assert.ok(sent[0].endsWith("Sale -> 100\nPayment -> 7500\ncc -> 10\nYene -> 7410"))
  assert.match(sent[1], /Group-wise/)
  const { replaySlip } = require("./dangers-slips.cjs")
  assert.deepEqual(replaySlip("sdc",quote).draws, [{market:"Sridevi",side:"close"}])
})

test("unresolved and cross-group replay requests hold settlement", async t => {
  const { boot, msg, sent, advance } = setup(t)
  const bot = boot()
  bot.receive(msg("1"))
  await bot.receive({ ...msg("2"), body: "SDC kra hyla", hasQuotedMsg:true,
    getQuotedMessage: async () => ({...msg("3"),from:"5@g.us"}) })
  advance()
  await assert.rejects(bot.check(), /Dangers/)
  assert.equal(sent.length,0)
})

test("same two reports for hishob and nightly delivery, including groups without games", async t => {
  const { boot, msg, sent, target, advance } = setup(t)
  target.participants = [{ id: { _serialized: "admin" }, isAdmin: true }]
  const bot = boot()
  await bot.check()
  bot.receive(msg("win"))
  bot.receive({ ...msg("loss"), from: "3@g.us", body: "MBC 124-100" })
  const cmd = { ...msg("cmd"), from: "2@g.us", type: "chat", body: "hishob", author: "admin" }
  await bot.command(cmd)
  await bot.command(cmd)
  assert.equal(sent.length, 2)
  advance()
  await bot.check()
  await boot().check()
  assert.equal(sent.length, 4)
  for (const index of [0,2]) {
    assert.match(sent[index], /All 4 groups.*\nMain Bazar close 6-123\n\nSale -> 110\nPayment -> 1500\ncc -> 11\nYene -> 1401/)
    assert.match(sent[index+1], /Dangers 🥶\*\nSale -> 10\nPayment -> 1500\ncc -> 1\nYene -> 1491/)
    assert.match(sent[index+1], /Rahul 90\/10 Dolphin\*\nSale -> 100\nPayment -> 0\ncc -> 10\nDene -> 90/)
    assert.equal(sent[index+1].match(/Balance -> 0/g).length, 2)
  }
})

test("pending manual results show both messages while daily waits", async t => {
  const { boot, msg, sent, target, advance } = setup(t)
  target.participants = [{ id: { _serialized: "admin" }, isAdmin: true }]
  const bot = boot(null)
  await bot.check()
  bot.receive(msg("bet"))
  await bot.command({ ...msg("cmd"), from: "2@g.us", type: "chat", body: "hishob", author: "admin" })
  advance()
  await assert.rejects(bot.check(), /Waiting/)
  assert.equal(sent.length, 2)
  for (const text of sent) assert.match(text, /Payment -> pending/)
})

test("restart after first receipt completes only the missing group report", async t => {
  const { dir, boot, msg, sent, advance } = setup(t)
  const bot = boot()
  bot.receive(msg("bet"))
  advance()
  fs.writeFileSync(path.join(dir, "dangers-2027-01-01.receipt"), JSON.stringify({status:"submitted"}))
  await boot().check()
  await boot().check()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /Group-wise/)
})

test("an uncertain second submission does not replay either report", async t => {
  const { boot, msg, sent, target, advance } = setup(t)
  const bot = boot()
  bot.receive(msg("bet"))
  advance()
  const send = target.sendMessage
  target.sendMessage = async text => {
    const message = await send(text)
    if (sent.length === 2) throw Error("ack missing")
    return message
  }
  await assert.rejects(bot.check(), /ack missing/)
  await boot().check()
  assert.equal(sent.length, 2)
})
