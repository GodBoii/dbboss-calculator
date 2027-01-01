const fs = require("node:fs")
const { read, dateAt, misses, report } = require("./group-reports.cjs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { validBase } = require(root + "/scripts/game-303030.cjs")

const help = [
  "*Group admin commands*",
  "status • settings • next",
  "hishob • hishob yesterday • hishob week • hishob month",
  "enable — start games in this group",
  "amount 1200 — set starting ₹ (120–4800, steps of 120)",
  "limit 3 — stop after 1–4 consecutive misses",
  "pause • resume • stop today (until midnight IST)",
  "confirm • cancel — within two minutes",
  "Changes affect this group only. Pending games still settle.",
].join("\n")
const aliases = new Map(Object.entries({
  "aajcha hishob": "hishob", "aaj ka hisab": "hishob", "aaj kiti profit zala": "hishob",
  "kal ka hisab": "hishob yesterday", "kalcha hishob": "hishob yesterday",
  "game band kar": "pause", "game chalu kar": "resume", "pudhcha game konta": "next",
  "hishob today": "hishob", menu: "help",
}))
function parse(body) {
  if (typeof body !== "string" || body.length > 80) return
  const text = body.trim().toLowerCase().replace(/^[/!]/, "").replace(/\s+/g, " ")
    .replace(/^(hisab|hisaab|hishab)\b/, "hishob")
  if (aliases.has(text)) return aliases.get(text)
  if (/^(help|status|settings|next|hishob( yesterday| week| month)?|enable|pause|resume|stop today|confirm|cancel|(amount|limit)( ₹?\d+)?)$/.test(text))
    return text.replace("₹", "")
}

const groupId = /^\d+(?:-\d+)?@g\.us$/
async function admin(client, chat, message) {
  const sender = message.fromMe ? client.info?.wid?._serialized : message.author
  if (!sender || !chat.isGroup || !Array.isArray(chat.participants)) return
  const find = id => chat.participants.find(p => p.id?._serialized === id)
  let participant = find(sender)
  if (!participant && client.getContactLidAndPhone) {
    const [ids] = await client.getContactLidAndPhone([sender])
    if (ids?.lid && ids.pn && [ids.lid, ids.pn].includes(sender))
      participant = find(sender === ids.lid ? ids.pn : ids.lid)
  }
  if (participant?.isAdmin || participant?.isSuperAdmin) return participant.id._serialized
}

function response(command, group, sender, now) {
  const { config, requests, dir } = group
  const today = dateAt(now)
  const state = read(dir + "/v2-test.json")
  const [action, value] = command.split(" ")
  if (action === "help") return help
  if (["status", "settings", "next", "hishob"].includes(action)) return report(command, group, now, state)
  if (group.locked) return "Scheduling disabled on the server for this group."
  if (action === "cancel") {
    return requests.delete(sender) ? "Cancelled." : "No pending change."
  }
  if (action === "confirm") {
    const request = requests.get(sender)
    requests.delete(sender)
    if (!request || now >= request.until || request.date !== today) return "No current request. Send the command again."
    if (request.patch.limit && state?.date === today && !state.stopped && misses(state) >= request.patch.limit)
      return "Already at that limit. Use stop today and change the limit tomorrow."
    return request.patch
  }
  if (action === "pause") return { paused: true }
  if (action === "stop") return { stopDate: today }
  requests.delete(sender)
  let patch, label
  if (action === "amount") {
    if (!validBase(Number(value))) return "Use amount 1200 • multiples of ₹120 up to ₹4800."
    patch = { base: Number(value) }
    label = "Starting amount ₹" + config.base + " → ₹" + patch.base + ". Current miss count stays."
  } else if (action === "limit") {
    if (!/^[1-4]$/.test(value)) return "Use limit 1 through limit 4."
    patch = { limit: Number(value) }
    label = "Daily consecutive miss limit " + config.limit + " → " + patch.limit
  } else {
    if (action === "resume" && !config.enabled) return "Send enable first."
    if (action === "enable" && config.enabled) return "Already enabled. Check status."
    if (config.stopDate === today || state?.date === today && state.stopped || state?.partial)
      return "Cannot restart during a daily stop or partial delivery."
    if (action === "resume" && !config.paused) return "Already active."
    patch = { enabled: true, paused: false }
    label = "Start scheduled games here"
  }
  const next = { ...config, ...patch }
  requests.set(sender, { patch, until: now + 120000, date: today })
  return label + "\nProgression " + Array.from({length: next.limit}, (_, i) => "₹" + next.base * 2 ** i).join(" → ") +
    "\nThis group only. Reply CONFIRM or CANCEL within 2 minutes."
}

function createGroups({ client, dir, legacyId, name, start, ready, now = Date.now, reserved = () => false }) {
  const groups = new Map()
  const boot = Math.floor(now() / 1000)
  const baseDir = dir + "/groups"
  fs.mkdirSync(baseDir, { recursive: true })
  function activate(group) {
    if (!group.locked && group.config.enabled && !group.schedule) {
      group.schedule = start(client, { id: group.id, dir: group.dir, ready,
        name: group.id === legacyId ? name : undefined, settings: () => group.config })
    }
  }
  function get(id) {
    if (!groupId.test(id)) throw Error("Invalid group ID")
    if (groups.has(id)) return groups.get(id)
    const legacy = id === legacyId
    const folder = legacy ? dir : baseDir + "/" + id
    const file = folder + "/controls.json"
    const saved = read(file)
    const config = saved?.config ?? { enabled: legacy, base: 600, limit: 4, paused: false }
    const group = { id, dir: folder, file, config, locked: legacy && !name,
      requests: new Map(), seen: saved?.seen ?? {}, history: saved?.history ?? [] }
    groups.set(id, group)
    activate(group)
    return group
  }
  if (legacyId && !reserved(legacyId)) get(legacyId)
  for (const id of fs.readdirSync(baseDir)) if (groupId.test(id) && !reserved(id)) get(id)

  async function handle(message, id, command) {
    const chat = await client.getChatById(id)
    if (chat?.id?._serialized !== id || !chat.isGroup) return
    const sender = await admin(client, chat, message)
    const time = now()
    if (!sender || !ready() || Math.abs(time - message.timestamp * 1000) > 120000) return
    const group = get(id)
    const key = message.id._serialized
    if (Object.hasOwn(group.seen, key)) return
    const result = response(command, group, sender, time)
    const change = typeof result === "object"
    const config = change ? { ...group.config, ...result } : group.config
    const seen = Object.fromEntries(Object.entries(group.seen).filter(([, expires]) => expires >= time))
    seen[key] = message.timestamp * 1000 + 120000
    const history = change ? [...group.history, { time, sender, patch: result }] : group.history
    fs.mkdirSync(group.dir, { recursive: true })
    fs.writeFileSync(group.file + ".tmp", JSON.stringify({ config, seen, history }), { flush: true, mode: 0o600 })
    fs.renameSync(group.file + ".tmp", group.file)
    Object.assign(group, { config, seen, history })
    if (change) group.requests.clear()
    activate(group)
    await chat.sendMessage(change ? "Saved. " + report("status", group, time, read(group.dir + "/v2-test.json")) : result)
  }

  const queues = new Map()
  function receive(message) {
    const id = message.fromMe ? message.to : message.from
    if (!ready() || reserved(id) || !groupId.test(id) || message.type !== "chat" || message.isForwarded ||
        !message.id?._serialized || !Number.isFinite(message.timestamp) || message.timestamp < boot) return
    const command = parse(message.body)
    if (!command) return
    const job = (queues.get(id) ?? Promise.resolve()).then(() => handle(message, id, command))
      .catch(error => console.error("Group command failed", error.message))
      .finally(() => { if (queues.get(id) === job) queues.delete(id) })
    queues.set(id, job)
    return job
  }
  const active = () => [...groups.values()].filter(g => g.schedule)
  return { receive, ack: (id, key, ack) => groups.get(id)?.schedule?.ack(key, ack),
    issues: () => active().flatMap(g => g.schedule.issues()),
    report: () => active().map(g => g.id + " • " + g.schedule.report()).join("\n") || "off",
    status: () => active().map(g => g.config.paused ? "paused" : g.config.stopDate === dateAt(now()) ? "stopped today" : g.schedule.status()).join(" | ") || "off" }
}

module.exports = { createGroups, parse, admin }
