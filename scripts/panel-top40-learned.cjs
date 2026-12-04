const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { readFileSync } = require("node:fs")
const { resolve } = require("node:path")
require("../research/dp_panel_v3/ts-loader.cjs")
const { ALL_PANELS, calculateSutta } = require("../src/lib/predictor/panel-utils.ts")

const artifact = readFileSync(resolve(__dirname, "../backtest_reports/2026-12-04/panel-top40-learned-cutoff-results.json"))
const frozen = JSON.parse(artifact)
const learnedCutoffDigest = createHash("sha256").update(artifact.toString("utf8").replace(/\r\n/g, "\n")).digest("hex")
const expertNames = ["proportional40", "sp26", "full40", "local", "recent", "pooled", "localBlend", "recentBlend"]

function learnedCutoff(channel, source) {
  if (channel === "close_pre" || !source.experts) return undefined
  const after = channel === "close_known"
  assert(after || channel === "open")
  const recipe = frozen[after ? "known" : "open"].selected
  const base = source.experts.sp30
  const candidates = expertNames.map(name => source.experts[name])
  const features = candidates.map(order => new Map(order.map((panel, rank) => [panel, (40 - rank) / 40])))
  const asRanks = order => new Map(order.map((panel, rank) => [panel, (40 - rank) / 40]))
  const baseRank = asRanks(base)
  const known = after ? new Set(source.openPanel) : null
  assert(!after || (source.openPanel?.length === 3 && ALL_PANELS.includes(source.openPanel)))
  if (after) {
    const unconditioned = source.before40
    const conditioned = source.fitted60?.slice(0, 40) ?? source.experts.full40
    candidates.push(unconditioned, conditioned)
    features.push(asRanks(unconditioned), asRanks(conditioned))
  }
  const fixed = new Set(base.slice(0, recipe.keep))
  const eligible = new Set([...base, ...candidates.flat()])
  const choices = ALL_PANELS.flatMap((panel, index) => {
    if (fixed.has(panel) || !eligible.has(panel)) return []
    const digits = new Set(panel)
    const values = features.map(ranks => ranks.get(panel) ?? 0)
    if (known) {
      const overlap = [...digits].filter(digit => known.has(digit)).length
      values.push(Number(overlap === 0), Number(overlap >= 2), Number(calculateSutta(panel) === calculateSutta(source.openPanel)),
        Number(digits.size === known.size))
    }
    values.push(baseRank.get(panel) ?? 0, Number(digits.size === 2), Number(digits.size === 1))
    assert.equal(values.length, recipe.weights.length)
    const fitted = values.reduce((sum, value, i) => sum + value * recipe.weights[i], 0)
    return [{ panel, index, score: (baseRank.get(panel) ?? 0) + recipe.strength * fitted }]
  })
  choices.sort((a, b) => b.score - a.score || a.index - b.index)
  return [...fixed, ...choices.slice(0, 40 - fixed.size).map(choice => choice.panel)]
}

module.exports = { learnedCutoff, learnedCutoffDigest }
