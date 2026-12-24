const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { setTimeout: sleep } = require("node:timers/promises")
const { schedule, ticket, settle, baseStake } = require("./game-ladder.cjs")
const { indiaISODate } = require("../src/lib/india-time.ts")
const { getRecordISODate } = require("../src/lib/db.ts")
const { ANALYSIS_MARKET_URLS } = require("../src/lib/analysis-markets.ts")
const { gameForecast, readChart } = require("./sutta-top5-live-input.cjs")

function message(slot, game, bet) {
  return [slot.date + " • " + slot.market + " " + slot.side + " • " + game,
    ...bet.lines.map(l => l.kind + " × ₹" + l.amount + "\n" + l.picks.join(" ")),
    "Total ₹" + bet.total].join("\n\n")
}

async function advance(state, io) {
  const { game, cap, every } = state
  if (state.sending) throw Error("Unconfirmed delivery. Check the group before resuming.")
  if (state.pending) {
    const { slot, bet } = state.pending
    if (io.now() < slot.result) return
    const actual = await io.outcome(slot)
    if (!actual) return
    const result = settle(bet, actual, state.misses, every)
    state.misses = result.misses
    state.multiplier = result.multiplier
    state.pending = null
    io.save(state)
  }
  if (baseStake(game) * state.multiplier > cap) return
  for (const slot of schedule(state.date)) {
    if (slot.cutoff <= state.last || slot.cutoff <= io.now() || slot.cutoff > io.now() + 300000) continue
    const row = await io.forecast(slot)
    if (!row) continue
    assert(row.market === slot.market && row.side === slot.side && row.date === slot.date)
    const bet = ticket(row, game, state.multiplier)
    if (!bet || io.now() >= slot.cutoff) continue
    assert(bet.total <= cap)
    state.last = slot.result
    state.pending = { slot, bet }
    state.sending = true
    io.save(state)
    await io.send(message(slot, game, bet))
    state.sending = false
    io.save(state)
    return
  }
}

async function whatsapp(root, group) {
  const local = require("node:module").createRequire(path.join(root, "package.json"))
  const { Client, LocalAuth } = local("whatsapp-web.js")
  const client = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(root, "auth") }),
    webVersionCache: { type: "none" },
    puppeteer: { executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" },
  })
  client.on("qr", code => local("qrcode-terminal").generate(code, { small: true }))
  await new Promise((resolve, reject) => {
    client.once("ready", resolve)
    client.once("auth_failure", reject)
    client.initialize().catch(reject)
  })
  const groups = (await client.getChats()).filter(c => c.isGroup)
  if (!group) {
    for (const c of groups) console.log(c.name, c.id._serialized)
    await client.destroy()
    return
  }
  const chat = groups.find(c => c.id._serialized === group)
  assert(chat, "Group ID unavailable")
  console.log("Selected group", chat.name)
  return async text => {
    const sent = await chat.sendMessage(text)
    assert(sent?.id, "No delivery identifier")
  }
}

async function outcome({ market, side, date }) {
  const { records } = await readChart(market, ANALYSIS_MARKET_URLS[market])
  const rows = records.filter(row => getRecordISODate(row) === date)
  return rows.length === 1 ? rows[0][side + "Panel"] : null
}

async function main() {
  const [mode, game, limit, cadence, group] = process.argv.slice(2)
  const root = path.join(process.env.LOCALAPPDATA, "dbboss-game-bot")
  fs.mkdirSync(root, { recursive: true })
  if (mode === "groups") return whatsapp(root)
  assert(["preview","send"].includes(mode), "Use groups, preview GAME CAP EVERY or send GAME CAP EVERY GROUP_ID")
  const cap = Number(limit), every = Number(cadence)
  assert(Number.isSafeInteger(cap) && cap >= baseStake(game) && [1,2].includes(every))
  if (mode === "send") assert(/^[0-9-]+@g\.us$/.test(group))
  const send = mode === "send" ? await whatsapp(root, group) : console.log
  const file = path.join(root, (mode === "send" ? group : "preview") + ".json")
  function save(state) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(state))
    fs.renameSync(file + ".tmp", file)
  }
  console.log("Monitoring IST shows", mode, game, cap, every, file)
  while (true) {
    const date = indiaISODate()
    let state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null
    if (state?.sending) throw Error("Delivery uncertain. Inspect " + file)
    if (!state || (state.date < date && !state.pending)) {
      state = { date, game, cap, every, misses: 0, multiplier: 1, last: 0 }
    }
    assert(state.game === game && state.cap === cap && state.every === every, "Finish the current daily game first")
    try {
      await advance(state, { now: Date.now, forecast: gameForecast, outcome, save, send })
    } catch (error) {
      if (state.sending) throw error
      console.warn(error.message)
    }
    await sleep(30000)
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1) })
module.exports = { advance, message }
