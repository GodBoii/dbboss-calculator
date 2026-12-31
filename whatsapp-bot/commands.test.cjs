const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const { createGroups } = require("./commands.cjs")

const legacyId = "123-456@g.us"
const other = "123456@g.us"

function setup(t) {
  const dir = fs.mkdtempSync(os.tmpdir() + "/commands-")
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const messages = []
  const started = new Map()
  let time = Date.parse("2026-12-24T19:00Z")
  let seq = 0
  const participants = [{ id: { _serialized: "1@lid" }, isAdmin: true },
    { id: { _serialized: "2@lid" }, isSuperAdmin: true }, { id: { _serialized: "3@lid" } }]
  const client = {
    info: { wid: { _serialized: "1@c.us" } },
    getContactLidAndPhone: async () => [{ lid: "1@lid", pn: "1@c.us" }],
    getChatById: async id => ({ id: { _serialized: id }, isGroup: true, participants,
      sendMessage: async body => messages.push(body) }),
  }
  const start = (_, options) => {
    started.set(options.id, options)
    return { isHoliday: () => false, status: () => "ready" }
  }
  const restart = () => createGroups({ client, legacyId, name: "Original", dir, start, now: () => time, ready: () => true })
  let handler = restart()
  async function send(body, from = legacyId, author = "1@lid", overrides = {}) {
    const n = messages.length
    await handler.receive({ body, from, author, type: "chat", timestamp: time / 1000,
      id: { _serialized: "msg-" + ++seq }, ...overrides })
    return messages[n]
  }
  return { dir, participants, started, send, restart: () => { handler = restart() }, advance: ms => { time += ms } }
}

test("only real group admins including linked phone and owner can command", async t => {
  const { send } = setup(t)
  for (const [id, author, overrides] of [[legacyId,"3@lid"], [legacyId,"9@lid"], ["1@c.us","1@lid"],
    [legacyId,"1@lid",{isForwarded:true}], [legacyId,"1@lid",{timestamp:1}]])
    assert.equal(await send("pause", id, author, overrides), undefined)
  assert.equal(await send("please pause"), undefined)
  assert.match(await send("!HELP", other, "2@lid"), /hishob week/)
  assert.match(await send("/status", "1@c.us", null, { fromMe: true, to: legacyId }), /Enabled/)
})

test("activation, settings, replay and history are scoped across restarts", async t => {
  const { send, started, restart, dir } = setup(t)
  assert.equal(started.get(legacyId).dir, dir)
  assert.match(await send("status", other), /Off/)
  assert.equal(started.size, 1)
  await send("enable", other)
  await send("confirm", other)
  assert.equal(started.size, 2)
  assert.match(await send("amount 1000", other), /multiples/)
  assert.match(await send("amount ₹1200", other), /CONFIRM/)
  assert.match(await send("confirm", legacyId), /No current/)
  assert.match(await send("confirm", other, "2@lid"), /No current/)
  const replay = { id: { _serialized: "confirmation" } }
  await send("confirm", other, "1@lid", replay)
  restart()
  await send("limit 2", other)
  assert.equal(await send("confirm", other, "1@lid", replay), undefined)
  assert.equal(started.get(other).settings().limit, 4)
  await send("confirm", other)
  assert.equal(started.get(other).settings().limit, 2)
  assert.equal(started.get(other).settings().base, 1200)
  assert.equal(started.get(legacyId).settings().base, 600)
  assert.equal(JSON.parse(fs.readFileSync(started.get(other).dir + "/controls.json")).history.length, 3)
  assert.match(await send("pudhcha game konta"), /IST/)
})

test("expiry, revocation, cancellation and daily stop", async t => {
  const { send, advance, participants } = setup(t)
  await send("amount 120")
  advance(120000)
  assert.match(await send("confirm"), /No current/)
  await send("amount 120")
  participants[0].isAdmin = false
  assert.equal(await send("confirm"), undefined)
  participants[0].isAdmin = true
  assert.match(await send("cancel"), /Cancelled/)
  await send("game band kar")
  assert.match(await send("status"), /Paused/)
  await send("game chalu kar")
  await send("confirm")
  await send("stop today")
  assert.match(await send("resume"), /Cannot/)
  advance(86400000)
  assert.match(await send("status"), /Enabled/)
})

test("IST reports include pending notes and only this group's available dates", async t => {
  const { send, dir } = setup(t)
  for (const date of ["2026-12-01","2026-12-24","2026-12-25"]) {
    fs.writeFileSync(dir + "/hishob-" + date + ".json", JSON.stringify({ date, last: 1, opening: 0, net: -540,
      entries: [{ market: "Kalyan", side: "open", stake: 600, gross: 0, net: -540, actual: "000" }],
      waiting: date.endsWith("25") }))
  }
  assert.match(await send("aajcha hishob"), /Pending results/)
  assert.match(await send("kal ka hisab"), /2026-12-24/)
  assert.match(await send("hishob week"), /-1,080/)
  assert.match(await send("hishob month"), /-1,620/)
  assert.match(await send("hishob month", other), /No games/)
})
