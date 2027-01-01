const fs = require("node:fs")
const { parseSlip, settle } = require("./dangers-slips.cjs")
const { sendOnce } = require("./test-message.cjs")

// The last draw is Main Bazar Close at 00:10 IST.
const day = ms => new Date(ms + 310 * 60000).toISOString().slice(0, 10)
const sourceName = "Dangers 🥶"
const destinationName = "Dangers Hishob"

function createDangers({ client, dir, source, destination, outcome, now = Date.now }) {
  if (![source, destination].every(id => /^\d+@g\.us$/.test(id)) || source === destination)
    throw Error("Invalid Dangers group configuration")
  const path = dir + "/dangers.json"
  const state = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) :
    { source, destination, start: day(now()), entries: {} }
  if (state.source !== source || state.destination !== destination) throw Error("Dangers group IDs changed")
  function save() {
    fs.writeFileSync(path + ".tmp", JSON.stringify(state), { mode: 0o600, flush: true })
    fs.renameSync(path + ".tmp", path)
  }
  save()
  const receipt = date => dir + "/dangers-" + date + ".receipt"
  async function group(id, name) {
    const chat = await client.getChatById(id)
    if (!chat?.isGroup || chat.id._serialized !== id || chat.name.trim() !== name)
      throw Error("Dangers group verification failed for " + name)
    return chat
  }
  const input = () => group(source, sourceName)
  const output = () => group(destination, destinationName)
  function record(msg, body = msg.body) {
    if ((msg.fromMe ? msg.to : msg.from) !== source || !msg.id?._serialized ||
        !Number.isFinite(msg.timestamp)) return false
    const date = day(msg.timestamp * 1000)
    if (date < state.start || fs.existsSync(receipt(date))) return false
    const key = msg.id._serialized
    const entries = state.entries
    if (msg.type && !["chat", "revoked", "image", "document", "video"].includes(msg.type) && body !== null) return false
    if (body === null || msg.type === "revoked" || !body || !/\d|[०-९]/.test(body) ||
        /^(?:t(?:otal)?\s*[-:=]?\s*)?₹?\s*[\d,]+$/i.test(body.trim())) {
      return deleteIfPresent(entries, key)
    }
    if (entries[key]?.body === body) return false
    entries[key] = { body, date }
    return true
  }
  let revision = 0
  function receive(msg, body) {
    if ((msg.fromMe ? msg.to : msg.from) !== source) return
    revision++
    if (record(msg, body)) save()
  }
  let lastSync = 0
  async function sync() {
    const before = revision
    const chat = await input()
    const since = lastSync || Date.parse(state.start + "T00:20:00+05:30")
    const started = now()
    let messages
    for (let limit = 100; ; limit *= 2) {
      messages = await chat.fetchMessages({ limit })
      if (messages.length < limit || messages.some(m => m.timestamp * 1000 < since)) break
      if (limit >= 3200) throw Error("Dangers history incomplete")
    }
    if (before !== revision) throw Error("Games changed during history sync")
    let changed = false
    for (const msg of messages) if (record(msg)) changed = true
    if (changed) save()
    lastSync = started
  }
  const entriesFor = date => Object.values(state.entries).filter(e => e.date === date)
  function slipsFor(date) {
    return entriesFor(date).map(e => parseSlip(e.body)).filter(Boolean)
  }
  async function reportDate(date) {
    const slips = slipsFor(date)
    if (!slips.length) return
    const signature = JSON.stringify(slips)
    const report = await settle(slips, date, outcome)
    const target = await output()
    if (signature !== JSON.stringify(slipsFor(date))) throw Error("Games changed during settlement")
    await sendOnce(client, destinationName, receipt(date), report, target)
  }
  let issue = ""
  async function check() {
    const today = day(now())
    const pending = () => [...new Set(Object.values(state.entries).map(e => e.date))]
      .filter(date => date < today && !fs.existsSync(receipt(date))).sort()
    if (!lastSync || now() - lastSync >= 15 * 60000 || pending().length) await sync()
    const errors = []
    for (const date of pending()) {
      try { await reportDate(date) }
      catch (error) { errors.push(date + " " + error.message) }
    }
    const cutoff = day(now() - 7 * 86400000)
    if (state.start < cutoff) {
      state.start = cutoff
      for (const [key, entry] of Object.entries(state.entries)) {
        if (entry.date < cutoff && fs.existsSync(receipt(entry.date))) delete state.entries[key]
      }
      save()
    }
    if (errors.length) throw Error(errors.join(" | "))
    issue = ""
  }
  async function run(ready) {
    for (;;) {
      if (ready()) {
        try { await check() }
        catch (error) {
          issue = error.message.split("\n")[0]
          console.error("Dangers hishob:", issue)
        }
      }
      await new Promise(resolve => setTimeout(resolve, 60000))
    }
  }
  async function control(action) {
    await input()
    const target = await output()
    if (action === "dangers-test") {
      // Synthetic results exercise both rates without submitting any games.
      const slips = [parseSlip("123-50 MBO"), parseSlip("244-25 Knc rnc"), parseSlip("456-9900 Time Bazar Open")]
      const demo = await settle(slips, "test", async ({ market }) =>
        ({ "Main Bazar": "123", "Kalyan Night": "244" })[market] ?? "789")
      return sendOnce(client, destinationName, receipt("test"), "*TEST ONLY • Sample Hishob*\n" + demo, target)
    }
    const file = receipt("test")
    const test = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null
    const ack = test?.id ? (await client.getMessageById(test.id))?.ack : null
    return "Both groups verified | " + slipsFor(day(now())).length + " slips | " +
      (issue || (lastSync ? "synced" : "starting")) + " | test " + (test?.status ?? "none") +
      " | ack " + (ack ?? test?.ack ?? "pending")
  }
  return { receive, run, control, check, reserved: id => id === source || id === destination }
}

function deleteIfPresent(entries, key) {
  if (!Object.hasOwn(entries, key)) return false
  delete entries[key]
  return true
}

module.exports = { createDangers, day }
