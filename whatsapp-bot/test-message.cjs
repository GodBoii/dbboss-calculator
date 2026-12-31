const fs = require("node:fs")

const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { multipliers, validBase } = require(root + "/scripts/game-303030.cjs")

const dummy = [
  "*TEST ONLY — dummy SP/DP, no bet*",
  "Demo Market • Open",
  "SP 123 456 789 × ₹10",
  "DP 112 334 × ₹5",
  "Simulated total ₹40",
  "WhatsApp delivery check only. No action required.",
].join("\n")

async function findGroup(client, name) {
  if (typeof name !== "string" || !name.trim()) throw Error("Exact group name required")
  const matches = (await client.getChats()).filter(chat => chat.isGroup &&
    chat.name.trim().toLowerCase() === name.trim().toLowerCase())
  if (matches.length !== 1) throw Error("Expected one exact group match, found " + matches.length)
  return matches[0]
}

async function sendOnce(client, name, file, message = dummy, target) {
  if (fs.existsSync(file)) throw Error("Test already attempted. Check status before any further action.")
  const group = target ?? await findGroup(client, name)
  const record = { name, groupId: group.id?._serialized, time: new Date().toISOString(), status: "unconfirmed" }
  fs.writeFileSync(file, JSON.stringify(record), { flag: "wx", mode: 0o600 })
  const result = await group.sendMessage(message)
  if (!result?.id?._serialized) throw Error("No message ID returned")
  record.id = result.id._serialized
  record.status = "submitted"
  record.ack = result.ack
  fs.writeFileSync(file, JSON.stringify(record))
  return record.status
}

function splitSlip(text, multiplier, base = 600) {
  const [header, ...lines] = text.split("\n\n")
  const total = lines.pop()
  if (!validBase(base) || !multipliers.includes(multiplier) || lines.length !== 3 || total !== "Total - ₹" + base * multiplier)
    throw Error("Invalid 30+30+30 slip")
  const seen = new Set()
  return lines.map((line, i) => {
    const amount = [10,5,5][i] * multiplier * base / 600
    const picks = line.split(' - ₹')[0].match(/\d{3}/g) ?? []
    if (!line.endsWith(" - ₹" + amount + " se 30 pana") || picks.length !== 30 ||
        picks.some(p => new Set(p).size !== (i === 2 ? 2 : 3))) throw Error("Invalid block")
    picks.forEach(p => seen.add(p))
    if (seen.size !== (i + 1) * 30) throw Error("Repeated panel")
    return [header, line, "Total - ₹" + amount * picks.length].join("\n\n")
  })
}

module.exports = { dummy, sendOnce, findGroup, splitSlip }
