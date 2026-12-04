const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")

const files = process.argv.slice(2)
assert(files.length, "Supply historical panel replay shards followed by the fresh replay shard")
const events = files.flatMap(file => readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1).map(line => JSON.parse(line)))
events.sort((a, b) => a.date.localeCompare(b.date) || a.market.localeCompare(b.market))
assert.equal(events.length, new Set(events.map(row => `${row.date}/${row.market}`)).size)

const experts = ["sp30", "sp28", "sp26", "full40", "localBlend", "recentBlend"]
const strategies = ["rankBlend", "weeklyAllocation", "marketAllocation", "weekdayAllocation"]
const periods = [
  ["development", "2026-07-01", "2026-09-01"], ["selection", "2026-09-01", "2026-11-01"],
  ["audit", "2026-11-01", "2026-12-02"], ["fresh", "2026-12-02", "2026-12-05"],
]
const ordinal = iso => Date.parse(`${iso}T00:00:00Z`) / 86400000
const weekday = day => (day + 4) % 7

function rankedBlend(lists) {
  const scores = Array(220).fill(0)
  for (const [list, weight] of lists) {
    list.forEach((panel, rank) => { scores[panel] += weight * (40 - rank) })
  }
  return scores.map((_, panel) => panel).sort((a, b) => scores[b] - scores[a] || a - b).slice(0, 40)
}

function allocation(prior, channel, row, scope) {
  const day = ordinal(row.date)
  const recent = prior.filter(item => item.day >= day - 60)
  const groups = {
    pooled: recent,
    market: recent.filter(item => item.market === row.market),
    weekday: recent.filter(item => weekday(item.day) === weekday(day)),
  }
  const candidates = ["sp30", "sp28", "sp26", "full40"]
  if (groups[scope].length < 20) return "sp30"
  const edge = candidate => {
    const compare = items => items.reduce((sum, item) => sum + item[channel].hits[candidate] - item[channel].hits.sp30, 0)
    const shrink = scope === "pooled" ? 0 : 30 * compare(groups.pooled) / groups.pooled.length
    return compare(groups[scope]) + shrink
  }
  return candidates.find(name => edge(name) === Math.max(...candidates.map(edge)))
}

function score(channel) {
  const observations = []
  const byDate = Map.groupBy(events, row => row.date)
  for (const rows of byDate.values()) {
    const firstDay = ordinal(rows[0].date) - 60
    const prior = observations.filter(row => row.day >= firstDay)
    for (const row of rows) {
      const source = row[channel]
      assert(experts.every(expert => source.experts[expert]?.length === 40))
      const actual = row.actual[channel === "open" ? 0 : 1]
      const staticBlend = rankedBlend([[source.experts.sp30, 2], [source.experts.full40, 1],
        [source.experts.localBlend, 1], [source.experts.recentBlend, 1]])
      const hits = { ...source.hits, rankBlend: Number(staticBlend.includes(actual)) }
      for (const [method, scope] of [["weeklyAllocation", "pooled"], ["marketAllocation", "market"], ["weekdayAllocation", "weekday"]]) {
        hits[method] = source.hits[allocation(prior, channel, row, scope)]
      }
      const before = row.close.experts.fitted40 ?? row.close.experts.full40
      const challenger = channel === "open" ? source.experts.full40 : source.experts.fitted40 ?? source.experts.full40
      hits.forwardBlend = Number(rankedBlend([[channel === "open" ? source.experts.sp30 : before, 1], [challenger, 1]]).includes(actual))
      row[channel].studyHits = hits
    }
    observations.push(...rows.map(row => ({ ...row, day: ordinal(row.date) })))
  }
  const summaries = {}
  for (const [period, start, end] of periods) {
    const rows = observations.filter(row => row.date >= start && row.date < end)
    summaries[period] = Object.fromEntries(["sp30", "merged60", "fitted60", "full40", "forwardBlend", ...strategies].map(name => {
      const comparable = rows.filter(row => row[channel].studyHits[name] !== undefined)
      const paired = comparable.map(row => [row[channel].studyHits[name], row[channel].studyHits.sp30])
      return [name, { draws: paired.length, hits: paired.reduce((n, [hit]) => n + hit, 0),
        wins: paired.filter(([hit, base]) => hit > base).length, losses: paired.filter(([hit, base]) => hit < base).length }]
    }))
  }
  const gain = (period, method) => summaries[period][method].wins - summaries[period][method].losses
  const selected = [...strategies, "full40", "forwardBlend"].filter(name => gain("development", name) >= 0 && gain("selection", name) > 0)
    .sort((a, b) => gain("selection", b) - gain("selection", a))[0] ?? "sp30"
  return { selected, periods: summaries }
}

console.log(JSON.stringify({ open: score("open"), known: score("known") }, null, 2))
