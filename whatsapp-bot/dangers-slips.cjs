const fs = require("node:fs")
const root = fs.existsSync("/model/scripts") ? "/model" : ".."
const { canonicalPanel, isTriple, isDoublePanel } = require(root + "/src/lib/predictor/panel-utils.ts")

// MN and MD stand for Milan. Keep Madhur and Supreme explicit to avoid collisions.
const markets = {
  Sridevi: "sd sri shri srideviday shridevi",
  "Time Bazar": "tb time timebazaar",
  "Madhur Day": "mdd madhd madhur madhday",
  "Milan Day": "md milan mild",
  "Rajdhani Day": "rd raj rajdhani rajd",
  "Supreme Day": "spd supd supreme sup",
  Kalyan: "k kl kly kalyanday",
  "Sridevi Night": "sdn sn srin shrin shridevinight",
  "Kalyan Night": "kn kln kalyann",
  "Madhur Night": "mdn madhn madhurn",
  "Supreme Night": "spn supn supremen",
  "Milan Night": "mn miln milann",
  "Rajdhani Night": "rn rajn rajdhanin",
  "Main Bazar": "mb main mainbazaar",
}
const aliases = new Map()
for (const [market, codes] of Object.entries(markets)) {
  for (const code of [market.toLowerCase().replaceAll(" ", ""), ...codes.split(" ")]) {
    if (aliases.has(code)) throw Error("Conflicting market code " + code)
    aliases.set(code, market)
  }
}

function drawsFor(label) {
  let words = label.replace(/\band\b/g, "").replace(/[^a-z]/g, "")
  const draws = []
  while (words) {
    let found
    for (const [code, market] of aliases) {
      if (!words.startsWith(code)) continue
      const suffix = /^(open|close|op|cl|o|c)/.exec(words.slice(code.length))?.[0]
      if (suffix && (!found || code.length > found.code.length)) found = { code, market, suffix }
    }
    if (!found) throw Error("Unknown market or side")
    const { code, market, suffix } = found
    const side = suffix.startsWith("o") ? "open" : "close"
    if (draws.some(d => d.market === market && d.side === side)) throw Error("Repeated market")
    draws.push({ market, side })
    words = words.slice(code.length + suffix.length)
  }
  if (!draws.length) throw Error("Missing market")
  return draws
}

function isSummary(body) {
  const text = body.toLowerCase().replace(/[*_~₹,]/g, "").trim()
  // A manually posted ledger can include market codes and stakes on each line.
  return (/^to(?:tal)?\s+\d+\s+p\s+\d+/m.test(text) &&
    /^(?:den[e]?|yen[e]?)\s+\d+\s*$/m.test(text)) ||
    (/^sale\s*[-:=> ]+\d+/m.test(text) && /^payment\s*[-:=> ]+\d+/m.test(text) &&
      /^(?:dene|yene|balance)\s*[-:=> ]+\d+/m.test(text))
}

function parseSlip(body) {
  if (isSummary(body)) return null
  let text = body.normalize("NFKC").toLowerCase().replace(/[*_~\x60]/g, "")
    .replace(/[०-९]/g, d => String(d.charCodeAt(0) - 2406)).trim()
  // Acknowledgements and standalone totals never add a second stake.
  if (!/\d/.test(text) || /^(?:t(?:otal)?\s*[-:=]?\s*)?₹?\s*[\d,]+$/.test(text)) return null
  if (!/\d{3}/.test(text) && !/\d.*\d/.test(text)) return null
  let declared
  text = text.replace(/\b(?:total|t)(?![a-z])\s*[:=-]?\s*₹?\s*(\d[\d,]*)?/g, (_, value) => {
    if (declared !== undefined) throw Error("Multiple totals")
    if (value) declared = Number(value.replaceAll(",", ""))
    return " "
  })
  let count
  text = text.replace(/\b(?:se\s+)?(\d+)\s*(?:pana|panna|patte|patta)\b/, (_, n) => {
    count = Number(n)
    return " "
  })
  text = text.replace(/\b(?:sp|dp|into|rs|se|each)\b|[x×@₹]/g, " ")
  const block = /\d[\s\d,./:|+=–—-]*\d/.exec(text)
  if (!block || block[0].length > 5000) throw Error("Invalid game block")
  const label = text.replace(block[0], " ")
  if (/\d/.test(label)) throw Error("Multiple amounts or blocks")
  const draws = drawsFor(label)
  const tokens = block[0].match(/\d+/g)
  const stake = Number(tokens.pop())
  const panels = tokens.map(canonicalPanel)
  if (!panels.length || panels.some(p => !p || isTriple(p)) || (count !== undefined && count !== panels.length))
    throw Error("Invalid SP/DP list or count")
  const sale = panels.length * stake * draws.length
  if (!Number.isSafeInteger(sale * 300) || sale <= 0 || (declared !== undefined && declared !== sale))
    throw Error("Invalid stake or total")
  return { draws, panels, stake, sale }
}

async function settle(slips, date, outcome) {
  const results = new Map()
  let sale = 0, payment = 0
  for (const slip of slips) {
    const resultDate = slip.date ?? date
    sale += slip.sale
    for (const { market, side } of slip.draws) {
      const key = resultDate + " " + market + " " + side
      if (!results.has(key)) {
        const actual = await outcome({ market, side, date: resultDate })
        if (!actual || canonicalPanel(actual) !== actual) throw Error("Waiting for " + key)
        results.set(key, actual)
      }
      for (const panel of slip.panels) {
        if (panel === results.get(key)) payment += slip.stake * (isDoublePanel(panel) ? 300 : 150)
      }
    }
  }
  if (!Number.isSafeInteger(sale * 300)) throw Error("Invalid sale")
  const net = (payment * 10 - sale * 9) / 10
  return ["Sale -> " + sale, "Payment -> " + payment, "cc -> " + sale / 10,
    (net > 0 ? "Yene" : net < 0 ? "Dene" : "Balance") + " -> " + Math.abs(net)].join("\n")
}

module.exports = { parseSlip, settle, markets, isSummary }
