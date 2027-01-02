const fs = require("node:fs")
const { calculateSutta, replayTarget, replaySlip, parseSlip, settle, markets, isSummary } = require("./dangers-slips.cjs")
const { admin, parse } = require("./commands.cjs")
const { sendOnce } = require("./test-message.cjs")

// The last draw is Main Bazar Close at 00:10 IST.
const day = ms => new Date(ms + 310 * 60000).toISOString().slice(0, 10)
const sourceNames = ["Dangers 🥶", "Rahul 90/10 Dolphin", "🇲🇰 NNNNN YYYYY 🇲🇰", "🕉️Punting fm cutting🕉️"]
const destinationName = "all grp Hishob"

function createDangers({ client, dir, source, additional = [], operators, destination, outcome, now = Date.now }) {
  const ids = [source, ...additional]
  const sources = new Map(ids.map((id, i) => [id, sourceNames[i]]))
  if (!operators?.length || !operators.every(id => /^\d+@(c\.us|lid)$/.test(id))) throw Error("Operator ID required")
  if (ids.length !== sourceNames.length || new Set([...ids, destination]).size !== ids.length + 1 ||
      ![...ids, destination].every(id => /^\d+@g\.us$/.test(id)))
    throw Error("Invalid Dangers group configuration")
  const path = dir + "/dangers.json"
  const state = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) :
    { source, destination, start: day(now()), entries: {}, since: day(now()) }
  if (state.source !== source || state.destination !== destination) throw Error("Dangers group IDs changed")
  function save() {
    fs.writeFileSync(path + ".tmp", JSON.stringify(state), { mode: 0o600, flush: true })
    fs.renameSync(path + ".tmp", path)
  }
  const binding = JSON.stringify([ids, operators])
  if (state.binding && state.binding !== binding) throw Error("Accounting identity changed")
  // Legacy records do not identify their authors. Re-read the current day under the new filter.
  if (!state.binding) {
    state.entries = {}
    state.start = state.since = day(now())
    state.binding = binding
  }
  state.results ??= {}
  state.seen ??= {}
  for (const [id, entry] of Object.entries(state.entries)) if (isSummary(entry.body)) delete state.entries[id]
  save()
  const receipt = date => dir + "/dangers-" + date + ".receipt"
  async function group(id, name) {
    const chat = await client.getChatById(id)
    if (!chat?.isGroup || chat.id._serialized !== id || chat.name.trim().replace(/\ufe0f/g, "") !== name.replace(/\ufe0f/g, ""))
      throw Error("Dangers group verification failed for " + name)
    return chat
  }
  const input = () => Promise.all(ids.map(id => group(id, sources.get(id))))
  const output = () => group(destination, destinationName)
  const keyOf = msg => msg.from + ":" + msg.id._serialized
  function record(msg, body = msg.body) {
    if (!sources.has(msg.from) || msg.fromMe || !operators.includes(msg.author) || !msg.id?._serialized ||
        !Number.isFinite(msg.timestamp)) return false
    const date = day(msg.timestamp * 1000)
    if (date < state.start || fs.existsSync(receipt(date))) return false
    const key = keyOf(msg)
    const target = msg.hasQuotedMsg && replayTarget(body)
    const entries = state.entries
    if (msg.type && !["chat", "revoked", "image", "document", "video"].includes(msg.type) && body !== null) return false
    if (body === null || msg.type === "revoked" || !body || (!target && !/\d|[०-९]/.test(body)) ||
        isSummary(body) || /^(?:t(?:otal)?\s*[-:=]?\s*)?₹?\s*[\d,]+$/i.test(body.trim())) {
      return deleteIfPresent(entries, key)
    }
    if (entries[key]?.body === body) return false
    entries[key] = { body, date, target, timestamp: msg.timestamp, group: sources.get(msg.from) }
    return true
  }
  let revision = 0
  async function resolveQuote(msg) {
    if (!msg.hasQuotedMsg || !msg.id?._serialized || !operators.includes(msg.author)) return
    const entry = state.entries[keyOf(msg)]
    if (!entry?.target || entry.quote) return
    try {
      const quote = await msg.getQuotedMessage()
      if (quote?.from !== msg.from || !quote.body || !Number.isFinite(quote.timestamp) ||
          entry !== state.entries[keyOf(msg)]) return
      entry.quote = { body: quote.body, timestamp: quote.timestamp }
      save()
    } catch {
      console.warn("Quoted game unavailable, holding report until next sync")
    }
  }
  function receive(msg, body) {
    if (!sources.has(msg.from) || !operators.includes(msg.author)) return
    revision++
    if (record(msg, body)) save()
    if (msg.hasQuotedMsg) return resolveQuote(msg)
  }
  let lastSync = 0
  async function sync() {
    const before = revision
    const chats = await input()
    const since = lastSync || Date.parse(state.start + "T00:20:00+05:30")
    const started = now()
    const batches = await Promise.all(chats.map(async chat => {
      for (let limit = 100; limit <= 3200; limit *= 2) {
        const messages = await chat.fetchMessages({ limit })
        if (messages.length < limit || messages.some(m => m.timestamp * 1000 < since)) return messages
      }
      throw Error("Group history incomplete")
    }))
    const messages = batches.flat()
    if (before !== revision) throw Error("Games changed during history sync")
    let changed = false
    for (const msg of messages) if (record(msg)) changed = true
    if (changed) save()
    for (const msg of messages) if (msg.hasQuotedMsg) await resolveQuote(msg)
    lastSync = started
  }
  const entriesFor = date => Object.values(state.entries).filter(e => e.date === date)
  function slipsFor(date) {
    return entriesFor(date).map(e => {
      try {
        const slip = e.target ? replaySlip(e.target, e.quote) : parseSlip(e.body, e.timestamp)
        return slip && { ...slip, group: e.group }
      } catch {
        const time = new Date((e.timestamp + 19800) * 1000).toISOString().slice(11, 16)
        throw Error(e.group + " " + date + " " + time + " IST")
      }
    }).filter(Boolean)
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
  // Cache per request so a result changing mid-report cannot split the totals.
  async function reports(slips, start, end, automatic) {
    const results = new Map()
    function shared(draw) {
      const key = draw.date + " " + draw.market + " " + draw.side
      if (!results.has(key)) results.set(key, lookup(draw))
      return results.get(key)
    }
    async function format(rows) {
      try { return await settle(rows, end, shared) }
      catch (error) {
        if (automatic) throw error
        const sale = rows.reduce((n, s) => n + s.sale, 0)
        return "Sale -> " + sale + "\nPayment -> pending\ncc -> " + sale / 10 + "\nBalance -> pending verification"
      }
    }
    const stamp = new Date(now() + 330 * 60000).toISOString().slice(11, 16)
    const period = start === end ? end : start + " to " + end
    const heading = title => "*" + period + " | " + title + " • " + stamp + " IST*"
    const combined = await format(slips)
    const groups = []
    for (const name of sourceNames) {
      const rows = slips.filter(s => s.group === name)
      groups.push("*" + name + "*\n" + await format(rows))
    }
    const draws = []
    if (start === end) {
      for (const [key, value] of results) {
        const panel = await value.catch(() => null)
        if (!panel) continue
        const digit = calculateSutta(panel)
        draws.push(key.slice(11) + " " + (key.endsWith(" close") ? digit + "-" + panel : panel + "-" + digit))
      }
    }
    const summary = [heading("All 4 groups"), ...draws, "", combined].join("\n")
    return [summary, heading("Group-wise") + "\n\n" + groups.join("\n\n")]
  }
  // Keep a pair together even if an admin command arrives during nightly delivery.
  let queue = Promise.resolve()
  function enqueue(send) {
    const job = queue.then(send)
    queue = job.catch(() => {})
    return job
  }
  const breakdown = date => receipt(date + "-groups")
  function needsReport(date) {
    if (!fs.existsSync(receipt(date))) return true
    if (fs.existsSync(breakdown(date))) return false
    return JSON.parse(fs.readFileSync(receipt(date), "utf8")).status === "submitted"
  }
  async function reportDate(date) {
    const slips = slipsFor(date)
    if (!slips.length) return
    const signature = JSON.stringify(slips)
    const [combined, groups] = await reports(slips, date, date, true)
    await enqueue(async () => {
      const target = await output()
      if (signature !== JSON.stringify(slipsFor(date))) throw Error("Games changed during settlement")
      if (!fs.existsSync(receipt(date))) await sendOnce(client, destinationName, receipt(date), combined, target)
      if (needsReport(date)) await sendOnce(client, destinationName, breakdown(date), groups, await output())
    })
  }
  let issue = ""
  async function check() {
    const today = day(now())
    const pending = () => [...new Set(Object.values(state.entries).map(e => e.date))]
      .filter(date => date < today && needsReport(date)).sort()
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
      "*all grp Hishob • Admin commands*",
      "status — today's slip count and sale",
      "settings — rates and daily timing",
      "markets — Open and Close codes",
      "hishob • hishob yesterday • hishob week • hishob month",
      "Combined first, then group-wise. Unverified results show as pending.",
    ].join("\n")
    if (command === "markets") return Object.entries(markets).map(([market, names]) => {
      const code = names.split(" ")[0].toUpperCase()
      return code + "O / " + code + "C — " + market
    }).join("\n")
    if (command === "settings" || command === "next")
      return "SP 150× • DP 300× • CC 10% of sale\nSutta 9× • Operator only • 4 groups • no K required.\nDaily combined and group-wise hishob after 00:20 IST once results are verified."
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
    catch (error) { return "Hishob on hold. Check the slip at " + error.message }
    const sale = slips.reduce((n, s) => n + s.sale, 0)
    if (command === "status") return today + " • " + slips.length + " slips • Sale " + sale +
      "\n" + sourceNames.map(name => name + " • " + slips.filter(s => s.group === name).reduce((n, s) => n + s.sale, 0)).join("\n") +
      (issue ? "\nA daily report or sync needs review." : "\nDaily check at 00:20 IST.")
    if (!slips.length) return "No games recorded for this period."
    const messages = await reports(slips, start < state.since ? state.since : start, end, false)
    if (JSON.stringify(collect()) !== JSON.stringify(slips)) return "Games changed. Request hishob again."
    return messages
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
    await enqueue(async () => {
      const response = await reply(action)
      for (const text of Array.isArray(response) ? response : [response]) {
        await (await output()).sendMessage(text)
      }
    })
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
    return "4 sources and destination verified | " + (await reply("status")) + " | " +
      (issue || (lastSync ? "synced" : "starting")) + " | test " + (test?.status ?? "none") +
      " | ack " + (ack ?? test?.ack ?? "pending")
  }
  return { receive, run, control, check, command, reserved: id => sources.has(id) || id === destination }
}

function deleteIfPresent(entries, key) {
  if (!Object.hasOwn(entries, key)) return false
  delete entries[key]
  return true
}

module.exports = { createDangers, day }
