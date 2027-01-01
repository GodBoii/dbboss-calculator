const fs = require("node:fs")
const { parseSlip, settle, markets, isSummary } = require("./dangers-slips.cjs")
const { admin, parse } = require("./commands.cjs")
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
    { source, destination, start: day(now()), entries: {}, since: day(now()) }
  if (state.source !== source || state.destination !== destination) throw Error("Dangers group IDs changed")
  function save() {
    fs.writeFileSync(path + ".tmp", JSON.stringify(state), { mode: 0o600, flush: true })
    fs.renameSync(path + ".tmp", path)
  }
  state.since ??= state.start
  state.results ??= {}
  state.seen ??= {}
  for (const [id, entry] of Object.entries(state.entries)) if (isSummary(entry.body)) delete state.entries[id]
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
        isSummary(body) || /^(?:t(?:otal)?\s*[-:=]?\s*)?₹?\s*[\d,]+$/i.test(body.trim())) {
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
  async function lookup(draw) {
    const key = draw.date + " " + draw.market + " " + draw.side
    if (state.results[key]) return state.results[key]
    const value = await outcome(draw)
    if (/^\d{3}$/.test(value) && draw.date < day(now())) {
      state.results[key] = value
      save()
    }
    return value
  }
  async function reportDate(date) {
    const slips = slipsFor(date)
    if (!slips.length) return
    const signature = JSON.stringify(slips)
    const report = await settle(slips, date, lookup)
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
      const keep = day(now() - 32 * 86400000)
      for (const [key, entry] of Object.entries(state.entries)) {
        if (entry.date < keep && fs.existsSync(receipt(entry.date))) delete state.entries[key]
      }
      for (const key of Object.keys(state.results)) if (key.slice(0, 10) < keep) delete state.results[key]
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
  async function reply(command) {
    if (command === "help") return [
      "*Dangers Hishob • Admin commands*",
      "status — today's slip count and sale",
      "settings — rates and daily timing",
      "markets — Open and Close codes",
      "hishob • hishob yesterday • hishob week • hishob month",
      "Reports wait for all results. Use / or ! if you like.",
    ].join("\n")
    if (command === "markets") return Object.entries(markets).map(([market, names]) => {
      const code = names.split(" ")[0].toUpperCase()
      return code + "O / " + code + "C — " + market
    }).join("\n")
    if (command === "settings" || command === "next")
      return "SP 150× • DP 300× • CC 10% of sale\nAll slips count without K.\nDaily hishob after 00:20 IST once results are verified."
    const today = day(now())
    const end = command === "hishob yesterday" ? day(now() - 86400000) : today
    const start = command === "hishob week" ? day(now() - 6 * 86400000) :
      command === "hishob month" ? today.slice(0, 8) + "01" : end
    if (!lastSync) return "Waiting for WhatsApp history sync."
    if (end < state.since) return "Tracking started on " + state.since + "."
    const collect = () => [...new Set(Object.values(state.entries).map(e => e.date))]
      .filter(d => d >= start && d <= end).flatMap(date => slipsFor(date).map(s => ({ ...s, date })))
    let slips
    try { slips = collect() }
    catch { return "Hishob on hold. Check the market, panel list and total on the original slips." }
    const sale = slips.reduce((n, s) => n + s.sale, 0)
    if (command === "status") return today + " • " + slips.length + " slips • Sale " + sale +
      (issue ? "\nA daily report or sync needs review." : "\nDaily check at 00:20 IST.")
    if (!slips.length) return "No games recorded for this period."
    const prefix = start < state.since ? "Records from " + state.since + "\n" : ""
    try {
      const report = await settle(slips, end, lookup)
      if (JSON.stringify(collect()) !== JSON.stringify(slips)) return "Games changed. Request hishob again."
      return prefix + report
    } catch {
      return prefix + "Sale -> " + sale + "\nWaiting for verified results. Payment and balance pending."
    }
  }
  const boot = Math.floor(now() / 1000)
  async function command(msg) {
    if ((msg.fromMe ? msg.to : msg.from) !== destination || msg.type !== "chat" || msg.isForwarded ||
        !msg.id?._serialized || !Number.isFinite(msg.timestamp) || msg.timestamp < boot ||
        Math.abs(now() - msg.timestamp * 1000) > 120000) return
    const action = /^[/!]?markets$/i.test(msg.body.trim()) ? "markets" : parse(msg.body)
    if (!action || !/^(help|status|settings|markets|next|hishob( yesterday| week| month)?)$/.test(action)) return
    const chat = await output()
    if (!await admin(client, chat, msg) || Object.hasOwn(state.seen, msg.id._serialized)) return
    for (const [id, expiry] of Object.entries(state.seen)) if (expiry < now()) delete state.seen[id]
    state.seen[msg.id._serialized] = msg.timestamp * 1000 + 120000
    save()
    const text = await reply(action)
    await (await output()).sendMessage(text)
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
  return { receive, run, control, check, command, reserved: id => id === source || id === destination }
}

function deleteIfPresent(entries, key) {
  if (!Object.hasOwn(entries, key)) return false
  delete entries[key]
  return true
}

module.exports = { createDangers, day }
