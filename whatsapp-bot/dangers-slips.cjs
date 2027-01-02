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

function replayTarget(body) {
  if (typeof body !== "string") return null
  const words = body.toLowerCase().replace(/[!*.,?]/g, " ").trim().replace(/\s+/g, " ")
  const match = /^([a-z ]+?) (?:kra|kara|kar|karo|lava|lav|play|करा)(?: (?:hyla|hyala|yala|ha|he|याला|ह्याला))?$/.exec(words)
  return match?.[1] ?? null
}

function replaySlip(target, quote) {
  if (!quote) throw Error("Missing quoted game")
  const original = parseSlip(quote.body, quote.timestamp)
  if (!original) throw Error("Invalid quoted game")
  const draws = drawsFor(target)
  return { bets: original.bets, draws, sale: original.sale / original.draws.length * draws.length }
}

function isSummary(body) {
  const text = body.toLowerCase().replace(/[*_~₹,]/g, "").trim()
  // A manually posted ledger can include market codes and stakes on each line.
  return /\b(?:den|dene|yen|yene|baki|live result|hukum results)\b/.test(text) || (/^to(?:tal)?\s+\d+\s+p\s+\d+/m.test(text) &&
    /^(?:den[e]?|yen[e]?)\s+\d+\s*$/m.test(text)) ||
    (/^sale\s*[-:=> ]+\d+/m.test(text) && /^payment\s*[-:=> ]+\d+/m.test(text) &&
      /^(?:dene|yene|balance)\s*[-:=> ]+\d+/m.test(text))
}


const { ALL_PANELS, calculateSutta } = require(root + "/src/lib/predictor/panel-utils.ts")
const { RESULT_CHECK_TIMINGS } = require(root + "/src/lib/market-schedule.ts")
const playable = ALL_PANELS.filter(p => !isTriple(p))
const familyKey = panel => [...panel].map(n => Number(n) % 5).sort().join("")

function inferDraw(label, timestamp) {
  const words = label.replace(/[^a-z]/g, "")
  let market = aliases.get(words)
  if (!market || !timestamp) return drawsFor(label)
  const minute = (Math.floor(timestamp / 60) + 330) % 1440
  if (minute >= 1080) market = ({
    Sridevi: "Sridevi Night", "Milan Day": "Milan Night", "Rajdhani Day": "Rajdhani Night",
    Kalyan: "Kalyan Night", "Madhur Day": "Madhur Night", "Supreme Day": "Supreme Night",
  })[market] ?? market
  const timing = RESULT_CHECK_TIMINGS[market]
  const time = minute < 20 && market === "Main Bazar" ? minute + 1440 : minute
  const side = time <= timing.openMinutes ? "open" : "close"
  if (time > timing.closeMinutes + 5) throw Error("Outside market window")
  return [{ market, side }]
}

function parseSlip(body, timestamp) {
  if (isSummary(body)) return null
  let text = body.normalize("NFKC").toLowerCase().replace(/[*_~\x60₹]/g, " ")
    .replace(/[०-९]/g, d => String(d.charCodeAt(0) - 2406))
    .replace(/श्री\s*देवी|shree\s*devi/g, "sridevi").replace(/टाईम|टाइम/g, "time")
    .replace(/मिलन/g, "milan").replace(/राजधानी/g, "rajdhani").replace(/कल्याण/g, "kalyan")
    .replace(/\b(tno|tine o)\b/g, "tbo").replace(/\b20\d\d-\d\d-\d\d\b/g, " ")
    .replace(/(\d)(rs|sp|dp|coman|common|fm|fml)\b/g, "$1 $2")
    .replace(/\b(rs|each|into|se)\b/g, " ").trim()
  if (!/\d/.test(text) || /^(?:t(?:otal)?\s*[-:=]?\s*)?[\d,]+$/.test(text) ||
      /^(?:pay(?:ment)?\s*[\d,]+|\d+\s+delete)$/.test(text)) return null
  if (text.length > 5000) throw Error("Oversize slip")
  let declared, count
  text = text.replace(/\b(?:total|t)(?![a-z])\s*[.:=-]*\s*(\d[\d,]*)?/g, (_, value) => {
    if (declared !== undefined) throw Error("Multiple totals")
    if (value) declared = Number(value.replaceAll(",", ""))
    return " "
  }).replace(/(\d+)\s*(?:pana|panna|patta)\b/, (_, n) => {
    count = Number(n)
    return " "
  })
  const bets = []
  function add(items, rate) {
    if (!items.length || !Number.isSafeInteger(+rate) || +rate <= 0) throw Error("Invalid stake")
    for (const item of items) {
      const pick = /^\d$/.test(item) ? item : canonicalPanel(item)
      if (!pick || (pick.length === 3 && isTriple(pick))) throw Error("Invalid pick")
      bets.push({ pick, rate: +rate })
    }
  }
  function expand(digits, kind, rate) {
    for (const d of digits) add(playable.filter(p => String(calculateSutta(p)) === d &&
      (kind === "spdp" || isDoublePanel(p) === (kind === "dp"))), rate)
  }
  function family(panel, rate) {
    add(playable.filter(p => familyKey(p) === familyKey(panel)), rate)
  }
  // Keep market words separate from the stake grammar.
  const label = []
  text = text.replace(/[a-z]+/g, word => {
    if (/^(sp|dp|spdp|family|fm|fml|coman|common|cp|patte|sutta|ank|x)$/.test(word)) return word
    label.push(word)
    return " "
  }).replace(/[\\|,/:+×@–—.-]/g, " ").replace(/\s+/g, " ").trim()
  const draws = inferDraw(label.join(" "), timestamp)
  const nums = s => s.match(/\d+/g) ?? []
  const parts = text.split(/\s*={3,}\s*/)
  if (parts.length > 1) {
    for (let i = 0; i < parts.length - 1; i++) {
      const block = parts[i]
      const m = /^(\d+ )?(spdp|sp|dp) (.+)$/.exec(block)
      const next = /^(\d+)(.*)$/.exec(parts[i+1])
      if (!m || !next || /[a-z]/.test(m[3])) throw Error("Invalid SP/DP block")
      const numbers = nums(m[3])
      const before = bets.length
      if (m[1]) expand(numbers, m[2], m[1])
      else {
        let digits = []
        for (const token of m[3].split(/\s+/).join(" ").match(/\d+\s*=\s*\d+|\d+/g) ?? []) {
          const [digit, rate] = token.split(/\s*=\s*/)
          digits.push(digit)
          if (rate) { expand(digits, m[2], rate); digits = [] }
        }
        if (digits.length) throw Error("Missing rate")
      }
      if (bets.slice(before).reduce((n,b) => n + b.rate, 0) !== +next[1]) throw Error("Subtotal mismatch")
      parts[i+1] = next[2].trim()
    }
    if (parts.at(-1)) throw Error("Extra block")
  } else {
    text = text.replace(/(?:sutta|ank)\b/g, "").trim()
    const common = /(\d) (?:coman|common) (\d+) sp (\d+) dp$/.exec(text)
    if (common) {
      for (const p of playable.filter(p => p.includes(common[1]))) add([p], isDoublePanel(p) ? common[3] : common[2])
      text = text.slice(0, common.index).trim()
    }
    const paired = /^([0-9 ]+) sp (\d+) dp (\d+)$/.exec(text)
    const combo = /^(\d{3}(?: \d{3})*)\s*=+\s*(\d+) (?:family|fm) (\d{3}(?: \d{3})*)\s*=+\s*(\d+) (.+)$/.exec(text)
    const special = /^fm (\d{3}(?: \d{3})*) (\d+) ([\d ]+) dp (\d+) patte (\d+) ([\d ]+)$/.exec(text)
    const bucket = /^(sp|dp|spdp) ([\d ]+)\s*=+\s*(\d+)$/.exec(text)
    const fml = /^(\d{3})\s*x\s*(\d+) (?:fml|fm) (\d{3})\s*x\s*(\d+)$/.exec(text)
    const cp = /^cp ([\d ]+)\s*=+\s*(\d+)$/.exec(text)
    const mixed = /^(\d)\s*=+\s*(\d+) ([\d ]+)\s*=+\s*(\d+) (\d{3}) fm\s*=+\s*(\d+)$/.exec(text)
    if (cp) {
      for (const pair of nums(cp[1])) {
        if (pair.length !== 2) throw Error("Invalid CP")
        add(Array.from({length:10}, (_, d) => pair + d), cp[2])
      }
    } else if (mixed) {
      add([mixed[1]],mixed[2])
      add(nums(mixed[3]),mixed[4])
      family(mixed[5],mixed[6])
    } else if (special) {
      for (const p of nums(special[1])) family(p, special[2])
      expand(nums(special[3]), "dp", special[4])
      add(nums(special[6]), special[5])
    } else if (combo) {
      add(nums(combo[1]), combo[2])
      for (const p of nums(combo[3])) family(p, combo[4])
      const picks = nums(combo[5])
      const rate = picks.pop()
      add(picks, rate)
    } else if (fml) {
      add([fml[1]], fml[2])
      family(fml[3], fml[4])
    } else if (paired) {
      expand(nums(paired[1]), "sp", paired[2])
      expand(nums(paired[1]), "dp", paired[3])
    } else if (bucket) expand(nums(bucket[2]), bucket[1], bucket[3])
    else if (text) {
      if (/^sp |^dp /.test(text) && /\d{3}/.test(text)) text = text.slice(3)
      if (!/^[\d =x]+$/.test(text)) throw Error("Unknown game type")
      const tokens = nums(text)
      const picks = []
      for (const [i, token] of tokens.entries()) {
        if (i === tokens.length - 1 || (picks.length && token.length !== 3 && picks[0].length === 3)) {
          add(picks, token)
          picks.length = 0
        } else picks.push(token)
      }
    }
  }
  const sale = bets.reduce((n,b) => n + b.rate, 0) * draws.length
  if (!Number.isSafeInteger(sale * 300) || sale <= 0 || (declared !== undefined && declared !== sale) ||
      (count !== undefined && count !== bets.length)) throw Error("Invalid stake or total")
  return { draws, bets, sale }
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
      for (const { pick, rate } of slip.bets) {
        const result = results.get(key)
        if (pick.length === 1 && +pick === calculateSutta(result)) payment += rate * 9
        if (pick === result) payment += rate * (isDoublePanel(pick) ? 300 : 150)
      }
    }
  }
  if (!Number.isSafeInteger(sale * 300)) throw Error("Invalid sale")
  const net = (payment * 10 - sale * 9) / 10
  return ["Sale -> " + sale, "Payment -> " + payment, "cc -> " + sale / 10,
    (net > 0 ? "Yene" : net < 0 ? "Dene" : "Balance") + " -> " + Math.abs(net)].join("\n")
}

module.exports = { calculateSutta, replayTarget, replaySlip, parseSlip, settle, markets, isSummary }
