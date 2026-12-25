const fs = require("node:fs")

const dummy = [
  "*TEST ONLY — dummy SP/DP, no bet*",
  "Demo Market • Open",
  "SP 123 456 789 × ₹10",
  "DP 112 334 × ₹5",
  "Simulated total ₹40",
  "WhatsApp delivery check only. No action required.",
].join("\n")

async function sendOnce(client, name, file, message = dummy) {
  if (typeof name !== "string" || !name.trim()) throw Error("Exact group name required")
  if (fs.existsSync(file)) throw Error("Test already attempted. Check status before any further action.")
  const matches = (await client.getChats()).filter(chat => chat.isGroup &&
    chat.name.trim().toLowerCase() === name.trim().toLowerCase())
  if (matches.length !== 1) throw Error("Expected one exact group match, found " + matches.length)
  const [group] = matches
  const record = { name, time: new Date().toISOString(), status: "unconfirmed" }
  fs.writeFileSync(file, JSON.stringify(record), { flag: "wx", mode: 0o600 })
  const result = await group.sendMessage(message)
  if (!result?.id?._serialized) throw Error("No message ID returned")
  record.id = result.id._serialized
  record.status = "submitted"
  record.ack = result.ack
  fs.writeFileSync(file, JSON.stringify(record))
  return record.status
}

module.exports = { dummy, sendOnce }
