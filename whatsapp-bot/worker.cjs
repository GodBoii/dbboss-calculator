const fs = require("node:fs")
const net = require("node:net")
const { Client, LocalAuth } = require("whatsapp-web.js")
const { sendOnce } = require("./test-message.cjs")

process.umask(0o077)
const socketPath = "/tmp/whatsapp.sock"
const file = "/data/dummy.json"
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

function record() {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null
}

client.on("qr", code => update("waiting for pairing", code))
client.on("authenticated", () => update("authenticated"))
client.on("ready", () => update("ready"))
client.on("message_ack", (msg, ack) => {
  if (!msg.fromMe) return
  const saved = record()
  if (saved?.id && saved.id === msg.id._serialized) {
    fs.writeFileSync(file, JSON.stringify({ ...saved, ack }))
    console.log("Test acknowledgement", ack)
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
  if (action === "test") {
    if (phase !== "ready") throw Error("Pair first")
    status = await sendOnce(client, name, file)
  } else if (action === "status") {
    const saved = record()
    if (saved) status += " | test " + saved.status + " | ack " + (saved.ack ?? "pending")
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
