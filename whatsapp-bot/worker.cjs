const fs = require("node:fs")
const net = require("node:net")
const { Client, LocalAuth } = require("whatsapp-web.js")
const { sendOnce, findGroup, splitSlip } = require("./test-message.cjs")

process.umask(0o077)
const socketPath = "/tmp/whatsapp.sock"
const file = "/data/dummy.json"
const slipFile = "/data/dummy-303030.json"
const parts = [1,2,3].map(i => ["block " + i, "/data/split-demo-" + i + ".json"])
const receipts = [["test", file], ["30+30+30", slipFile], ...parts]
const client = new Client({
  authStrategy: new LocalAuth({ dataPath: "/data/auth" }),
  webVersionCache: { type: "none" },
  puppeteer: { executablePath: "/usr/bin/chromium", headless: true, args: ["--no-sandbox"] },
})
const viewers = new Set()
let phase = "starting"
let qr
let stopping = false

function update(status, code) {
  phase = status
  qr = code
  console.log(status)
  for (const viewer of viewers) {
    viewer.write(JSON.stringify({ status, qr }) + "\n")
    if (phase === "ready") viewer.end()
  }
}

function record(path) {
  return fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : null
}

client.on("qr", code => update("waiting for pairing", code))
client.on("authenticated", () => update("authenticated"))
client.on("ready", () => update("ready"))
const { start, verifiedId, outcome } = require("./scheduled.cjs")
const name = process.env.V2_TEST_GROUP
const blocks = parts.map(([, path]) => record(path))
const legacyId = name ? verifiedId(name, blocks) : blocks[0]?.groupId
const ready = () => phase === "ready" && !stopping
const source = process.env.DANGERS_SOURCE
const destination = process.env.DANGERS_DESTINATION
const dangers = source || destination ? require("./dangers.cjs").createDangers({
  client, dir: "/data", source, destination, outcome,
  additional: process.env.HISHOB_GROUPS?.split(","),
  operators: process.env.HISHOB_OPERATOR?.split(","),
}) : null
const schedule = require("./commands.cjs").createGroups({
  client, dir: "/data", legacyId, name, start, ready, reserved: dangers?.reserved,
})
client.on("message_create", msg => {
  if (dangers && (msg.fromMe ? msg.to : msg.from) === destination) {
    if (ready()) dangers.command(msg).catch(error => console.error("Dangers command failed", error.message))
    return
  }
  if (dangers?.reserved(msg.fromMe ? msg.to : msg.from)) return dangers.receive(msg)
  return schedule.receive(msg)
})
if (dangers) {
  client.on("message_edit", (msg, body) => dangers.receive(msg, body))
  client.on("message_revoke_everyone", (msg, original) => dangers.receive(original ?? msg, null))
  client.once("ready", () => dangers.run(ready))
}
client.on("message_ack", (msg, ack) => {
  if (!msg.fromMe) return
  schedule.ack(msg.to, msg.id._serialized, ack)
  for (const [,path] of receipts) {
    const saved = record(path)
    if (saved?.id && saved.id === msg.id._serialized) {
      fs.writeFileSync(path, JSON.stringify({ ...saved, ack }))
      console.log("Test acknowledgement", ack)
    }
  }
})

async function handle(socket, { action, name }) {
  if (action === "pair" && phase !== "ready") {
    viewers.add(socket)
    socket.on("close", () => viewers.delete(socket))
    socket.write(JSON.stringify({ status: phase, qr }) + "\n")
    return
  }
  let status = phase
  if (action === "dangers-test" || action === "dangers-status") {
    if (!ready() || !dangers) throw Error("Dangers unavailable")
    status = await dangers.control(action)
  } else if (action === "test") {
    if (phase !== "ready") throw Error("Pair first")
    status = await sendOnce(client, name, file)
  } else if (action === "test-303030") {
    if (phase !== "ready") throw Error("Pair first")
    status = await sendOnce(client, name, slipFile, require("./dummy-303030.cjs"))
  } else if (action === "test-split") {
    if (phase !== "ready") throw Error("Pair first")
    const messages = splitSlip(require("./dummy-303030.cjs"), 1)
    const group = await findGroup(client, name)
    if (!group.id._serialized.endsWith("@g.us") ||
        name.trim().toLowerCase() !== record(slipFile)?.name?.trim().toLowerCase())
      throw Error("Use the previously tested group")
    for (const [i, message] of messages.entries()) {
      status = await sendOnce(client, name, parts[i][1], message, group)
    }
  } else if (action === "monitor") {
    status = schedule?.report() ?? "V2 off"
  } else if (action === "health" && schedule) {
    const issues = schedule.issues()
    if (issues.length) throw Error(issues.join(" | "))
  } else if (action === "status") {
    status += " | V2 " + (schedule?.status() ?? "off")
    for (const [label, path] of receipts) {
      const saved = record(path)
      if (saved) status += " | " + label + " " + saved.status + " | ack " + (saved.ack ?? "pending")
    }
  } else if (!["health", "pair"].includes(action)) throw Error("Use status, pair or test GROUP")
  socket.end(JSON.stringify({ status }) + "\n")
}

fs.rmSync(socketPath, { force: true })
const server = net.createServer(socket => {
  socket.on("error", () => socket.destroy())
  let buffer = ""
  socket.setEncoding("utf8")
  socket.on("data", chunk => {
    buffer += chunk
    if (buffer.length > 2048) return socket.destroy()
    if (!buffer.includes("\n")) return
    socket.pause()
    Promise.resolve().then(() => handle(socket, JSON.parse(buffer)))
      .catch(error => socket.end(JSON.stringify({ error: error.message }) + "\n"))
  })
})
server.listen(socketPath)

async function stop(code) {
  if (stopping) return
  stopping = true
  server.close()
  setTimeout(() => process.exit(code), 15000).unref()
  await client.destroy().catch(() => {})
  process.exit(code)
}
process.on("SIGTERM", () => stop(0))
process.on("SIGINT", () => stop(0))
client.on("disconnected", () => stop(1))
client.on("auth_failure", () => stop(1))
client.initialize().catch(error => {
  console.error("WhatsApp startup failed", error.message.split("\n")[0])
  stop(1)
})
