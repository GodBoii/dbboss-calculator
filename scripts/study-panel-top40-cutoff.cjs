const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")

const alternatives = ["proportional40", "sp26", "full40", "localBlend", "recentBlend"]
const variants = [4, 8, 12].flatMap(swaps => [1, 2, 3].flatMap(minVotes => [false, true].map(keepKind => ({ swaps, minVotes, keepKind }))))
const panelKind = []
const digits = "1234567890"
for (let a = 0; a < digits.length; a++) {
  for (let b = a; b < digits.length; b++) {
    for (let c = b; c < digits.length; c++) panelKind.push(new Set([a, b, c]).size)
  }
}

function swapCutoff(base, challengerLists, { swaps, minVotes, keepKind }) {
  const selected = new Set(base)
  const votes = new Map()
  const strength = new Map()
  for (const list of challengerLists) {
    list.forEach((panel, rank) => {
      votes.set(panel, (votes.get(panel) ?? 0) + 1)
      strength.set(panel, (strength.get(panel) ?? 0) + (40 - rank))
    })
  }
  const consensus = (a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0)
    || (strength.get(b) ?? 0) - (strength.get(a) ?? 0)
  const incoming = [...votes.keys()].filter(panel => !selected.has(panel) && votes.get(panel) >= minVotes)
    .sort((a, b) => consensus(a, b) || a - b)
  const outgoing = base.slice(-swaps).reverse().sort((a, b) => consensus(b, a))
  for (const panel of incoming) {
    const slot = outgoing.findIndex(current => (!keepKind || panelKind[current] === panelKind[panel]) && consensus(panel, current) < 0)
    if (slot < 0) continue
    selected.delete(outgoing[slot])
    outgoing.splice(slot, 1)
    selected.add(panel)
    if (outgoing.length === 0) break
  }
  return [...selected]
}

const periods = {
  development: ["2026-07-01", "2026-09-01"], selection: ["2026-09-01", "2026-11-01"],
  audit: ["2026-11-01", "2026-12-02"], extension: ["2026-12-02", "2026-12-05"],
}

function study(rows, channel) {
  const details = variants.map(rule => {
    const draws = rows.map(row => {
      const source = row[channel]
      const before = row.close.experts.fitted40 ?? row.close.experts.full40
      const candidateLists = alternatives.map(name => source.experts[name])
      if (channel === "known") candidateLists.push(before)
      const panels = swapCutoff(source.experts.sp30, candidateLists, rule)
      assert.equal(new Set(panels).size, 40)
      const win = Number(panels.includes(row.actual[channel === "open" ? 0 : 1]))
      return { date: row.date, market: row.market, candidate: win, base: source.hits.sp30 }
    })
    const report = Object.fromEntries(Object.entries(periods).map(([name, [start, end]]) => {
      const paired = draws.filter(row => row.date >= start && row.date < end)
      return [name, { draws: paired.length, candidate: paired.reduce((n, row) => n + row.candidate, 0),
        baseline: paired.reduce((n, row) => n + row.base, 0), wins: paired.filter(row => row.candidate > row.base).length,
        losses: paired.filter(row => row.candidate < row.base).length }]
    }))
    return { rule, report }
  })
  const gain = (item, period) => item.report[period].wins - item.report[period].losses
  const selected = details.filter(item => gain(item, "development") >= 0 && gain(item, "selection") > 0)
    .sort((a, b) => gain(b, "selection") - gain(a, "selection") || a.rule.swaps - b.rule.swaps)[0] ?? null
  return { selected, details }
}

if (require.main === module) {
  const files = process.argv.slice(2)
  assert(files.length, "Pass historical replay JSONL shards and the December extension shard")
  const rows = files.flatMap(file => readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1).map(line => JSON.parse(line)))
  assert.equal(rows.length, new Set(rows.map(row => `${row.date}/${row.market}`)).size)
  console.log(JSON.stringify({ open: study(rows, "open"), known: study(rows, "known") }, null, 2))
}

module.exports = { swapCutoff }
