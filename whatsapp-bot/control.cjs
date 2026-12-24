const net = require("node:net")
const [action, ...args] = process.argv.slice(2)
const socket = net.createConnection("/tmp/whatsapp.sock")
socket.on("connect", () => socket.write(JSON.stringify({ action, name: args.join(" ") }) + "\n"))
socket.on("error", () => { console.error("Worker unavailable"); process.exitCode = 1 })
let data = ""
socket.setEncoding("utf8")
socket.on("data", chunk => {
  data += chunk
  while (data.includes("\n")) {
    const i = data.indexOf("\n")
    const { status, error, qr } = JSON.parse(data.slice(0, i))
    data = data.slice(i + 1)
    if (error) { console.error(error); process.exitCode = 1 }
    else if (qr) {
      console.clear()
      console.log("WhatsApp > Linked devices > Link a device")
      require("qrcode-terminal").generate(qr, { small: true })
    } else if (action !== "health") {
      if (action === "pair") console.clear()
      console.log(status)
    }
  }
})
