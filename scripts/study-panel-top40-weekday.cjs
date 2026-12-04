const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")

const periods = {
  development: ["2026-07-01", "2026-09-01"],
  selection: ["2026-09-01", "2026-11-01"],
  audit: ["2026-11-01", "2026-12-02"],
  extension: ["2026-12-02", "2026-12-05"],
}

function weekPart(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  assert(Number.isInteger(day), date)
  return day >= 1 && day <= 4 ? "monday_to_thursday" : "friday_to_sunday"
}

const alternatives = {
  fitted: row => row.known.hits.fitted40,
  retainBeforeOpen: row => row.close.hits.fitted40 ?? row.close.hits.full40,
  unrestricted: row => row.known.hits.full40,
  fewerSP: row => row.known.hits.sp28,
}

function study(rows) {
  assert.equal(rows.length, new Set(rows.map(row => `${row.date}/${row.market}`)).size)
  const result = {}
  for (const group of ["monday_to_thursday", "friday_to_sunday"]) {
    result[group] = {}
    for (const [name, forecast] of Object.entries(alternatives)) {
      result[group][name] = Object.fromEntries(Object.entries(periods).map(([period, [start, end]]) => {
        const pairs = rows.filter(row => row.date >= start && row.date < end && weekPart(row.date) === group)
          .map(row => [row.known.hits.sp30, forecast(row)]).filter(([, challenger]) => challenger !== undefined)
        assert(pairs.every(pair => pair.every(hit => hit === 0 || hit === 1)))
        return [period, {
          draws: pairs.length,
          base: pairs.reduce((sum, [hit]) => sum + hit, 0),
          hits: pairs.reduce((sum, [, hit]) => sum + hit, 0),
          wins: pairs.filter(([base, hit]) => hit > base).length,
          losses: pairs.filter(([base, hit]) => hit < base).length,
        }]
      }))
    }
  }
  return result
}

if (require.main === module) {
  const files = process.argv.slice(2)
  assert(files.length, "Pass the historical and December Top 40 JSONL replay shards")
  const rows = files.flatMap(path => readFileSync(path, "utf8").trim().split(/\r?\n/).slice(1).map(line => JSON.parse(line)))
  console.log(JSON.stringify(study(rows), null, 2))
}

module.exports = { study, weekPart }
