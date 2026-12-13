import { POOLED_ANALYSIS_MARKETS } from "./analysis-markets"
import type { CombinedSide } from "./combined-prediction"
import { getRecordISODate, type PanelRecord } from "./db"
import { ALL_PANELS, calculateSutta } from "./predictor/panel-utils"
import { COMBINED_PANEL_SHORTLIST_COUNT } from "./prediction-contract"
import fit from "./combined-market-fit.json"

const index = new Map(ALL_PANELS.map((p, i) => [p, i]))
const digits = ALL_PANELS.map(p => [...new Set([...p].map(Number))])
const sutta = ALL_PANELS.map(calculateSutta)
const pairs = Array.from({ length: 10 }, (_, i) => Array.from({ length: 9 - i }, (_, j) => [i, i + 1 + j])).flat()
const membership = digits.map(d => pairs.flatMap(([a, b], i) => d.includes(a) && d.includes(b) ? [i] : []))
const dayMs = 86400000
const zero = () => ALL_PANELS.map(() => 0)
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
const mean = (a: number[]) => sum(a) / a.length
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)
function centered(a: number[]) {
  const m = mean(a)
  return a.map(v => v - m)
}
function standard(a: number[], clip = Infinity) {
  const x = centered(a)
  const scale = Math.sqrt(dot(x, x) / x.length) + 1e-5
  return x.map(v => Math.min(clip, Math.max(-clip, v / scale)))
}
const unit = (a: number[]) => standard(a, 3)
function distribution(scores: number[]) {
  const top = Math.max(...scores)
  const weights = scores.map(v => Math.exp(v - top))
  const total = sum(weights)
  return weights.map(v => v / total)
}
function hist(slots: number[]) {
  const counts = zero()
  for (const slot of slots) counts[slot]++
  return counts
}
function incidence(counts: number[], groups: number[][], size: number) {
  const totals = Array<number>(size).fill(0)
  counts.forEach((v, i) => { for (const j of groups[i]) totals[j] += v })
  return groups.map(group => group.length ? mean(group.map(j => totals[j])) : 0)
}
function aggregates(counts: number[]) {
  const totals = Array<number>(10).fill(0)
  counts.forEach((v, i) => { totals[sutta[i]] += v })
  return [counts, sutta.map(s => totals[s]), incidence(counts, digits, 10)]
}

type Draw = { day: number; panel: number; open: number }
type History = { own: Draw[]; pool: Draw[]; day: number }
function history(market: string, target: string, prior: Record<string, PanelRecord[]>): History | null {
  const day = Date.parse(target) / dayMs
  const fields: History = { day, own: [], pool: [] }
  for (const name of new Set([...POOLED_ANALYSIS_MARKETS, market])) {
    if (!prior[name]?.length) return null
    for (const row of prior[name]) {
      const date = getRecordISODate(row)
      const open = index.get(row.openPanel)
      const panel = market === "Main Bazar" ? open : index.get(row.closePanel)
      if (!date || date >= target || open === undefined || panel === undefined) continue
      const draw = { day: Date.parse(date) / dayMs, panel, open }
      fields.pool.push(draw)
      if (name === market) fields.own.push(draw)
    }
  }
  return fields.own.length >= 180 ? fields : null
}

const panels = (draws: Draw[]) => draws.map(r => r.panel)
function joint({ day, own, pool }: History, phase: number, open?: number) {
  const previous = own[own.length - 1].panel
  const features = [
    digits.map(d => Number(d.length === 2)), digits.map(d => Number(d.length === 1)),
    digits.map(d => d.filter(i => digits[previous].includes(i)).length),
    sutta.map(s => Number(s === sutta[previous])), digits.map(d => Number(d.length === digits[previous].length)),
    digits.map(d => Math.abs(sum(d) - 13)),
  ]
  for (const span of [14, 90, 365, 600]) {
    for (const list of [pool.filter(r => r.day >= day - span), own.slice(-span)]) {
      const counts = hist(panels(list))
      const [, houses, appearance] = aggregates(counts)
      features.push(counts.map(Math.log1p), counts.map(c => Number(c === 0)), houses, appearance,
        incidence(counts, membership, pairs.length))
    }
  }
  features.push(...aggregates(hist(panels(pool.filter(r => (day - r.day) % 7 === 0)))))
  if (open !== undefined) {
    features.push(digits.map(d => d.filter(i => digits[open].includes(i)).length),
      sutta.map(s => Number(s === sutta[open])), digits.map((_, i) => Number(i === open)),
      digits.map(d => Number(d.length === 2 && digits[open].length === 2)))
    features.push(...aggregates(hist(panels(pool.filter(r => sutta[r.open] === sutta[open])))),
      ...aggregates(hist(panels(pool.filter(r => digits[r.open].length === digits[open].length)))))
  }
  const scores = zero()
  features.forEach((values, j) => {
    const weight = fit.joint[phase][j]
    standard(values).forEach((v, i) => { scores[i] += weight * v })
  })
  return distribution(scores)
}

// The supervised coefficients were frozen before the first replay date.
// Each new forecast recomputes its features using strictly earlier draws.
function rerank(features: number[][], weights: number[]) {
  const columns = features.map(centered)
  return features[0].map((_, i) => {
    const row = columns.map(col => Math.max(-4, Math.min(4, col[i])))
    return dot([...row, ...row.slice(1).map(v => v * row[0])], weights)
  })
}
function annual(h: History) {
  const counts = hist(panels(h.pool.filter(r => r.day >= h.day - 365)))
  const total = sum(counts) + counts.length
  return counts.map(c => (c + 1) / total)
}
function local(h: History, year: number[], span: number) {
  const counts = hist(panels(h.own.filter(r => r.day >= h.day - span)))
  const total = sum(counts) + 90
  return counts.map((c, i) => (c + 90 * year[i]) / total)
}
function absentMass(p: number[]) {
  return pairs.map(([a, b]) => p.reduce((s, v, i) => s + (!digits[i].includes(a) && !digits[i].includes(b) ? v : 0), 0))
}
type Input = { market: string; target: string; prior: Record<string, PanelRecord[]>; picks: CombinedSide; mass: number[] }

export function marketAbsence({ market, target, prior, picks, mass }: Input) {
  if (market !== "Main Bazar" || target < fit.start) return picks.absentDigits
  const h = history(market, target, prior)
  if (!h) return picks.absentDigits
  const year = annual(h)
  const scores = rerank([pairs.map(pair => Number(pair.every(d => picks.absentDigits.includes(d)))),
    ...[mass, joint(h, 0), year, local(h, year, 45), local(h, year, 720)].map(p => unit(absentMass(p)))], fit[market])
  // The present pair is already displayed independently. Never displace it.
  const allowed = scores.map((v, i) => pairs[i].some(d => picks.presentDigits.includes(d)) ? -Infinity : v)
  return [...pairs[allowed.indexOf(Math.max(...allowed))]]
}

// Estimate how the last Close changes the local panel and digit frequencies.
function context(h: History, year: number[]) {
  const last = h.own[h.own.length - 1]
  const transitions = h.own.flatMap((to, i) =>
    i && to.day - h.own[i - 1].day <= 3 ? [{ from: h.own[i - 1].panel, to: to.panel }] : [])
  if (h.day - last.day > 3 || transitions.length < 60) return null
  const all = hist(transitions.map(r => r.to)).map(c => c / transitions.length)
  function residual(match: (from: number) => boolean, shrink: number) {
    const slots = transitions.filter(r => match(r.from)).map(r => r.to)
    return hist(slots).map((c, i) => (c - slots.length * all[i]) / (slots.length + shrink))
  }
  const byType = residual(i => digits[i].length === digits[last.panel].length, 90)
  const byHouse = residual(i => sutta[i] === sutta[last.panel], 50)
  const byDigit = digits[last.panel].map(d => incidence(residual(i => digits[i].includes(d), 80), digits, 10))
  const lift = unit(all.map((_, i) => .18 * byType[i] + .42 * byHouse[i] + .09 * mean(byDigit.map(a => a[i]))))
  const unitLift = unit(lift)
  return unit(distribution(year.map((p, i) => Math.log(p) + .32 * unitLift[i])))
}

function top40(scores: number[]) {
  return scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b)
    .slice(0, COMBINED_PANEL_SHORTLIST_COUNT).map(i => ALL_PANELS[i])
}

type CloseInput = Input & { declared: string | null; baseline: string[] }
export function marketClose40({ market, target, prior, picks, mass, declared, baseline }: CloseInput) {
  if (target < fit.start || (declared ? market !== "Supreme Day"
    : !["Milan Day", "Rajdhani Night", "Time Bazar", "Supreme Night"].includes(market))) return baseline
  const h = history(market, target, prior)
  if (!h) return baseline
  const year = annual(h)
  if (market === "Milan Day") return top40(year)
  const open = declared ? index.get(declared) : undefined
  const ml = joint(h, declared ? 2 : 1, open)
  if (market === "Rajdhani Night") return top40(ml)

  const included = ALL_PANELS.map(p => Number(baseline.includes(p)))
  const experts = [mass, ml, year, local(h, year, 45), local(h, year, 720)].map(unit)
  if (market === "Supreme Night") {
    const signal = context(h, year)
    if (!signal) return baseline
    experts.splice(4, 0, unit(local(h, year, 180)))
    return top40(included.map((v, i) => v + .12 * experts[0][i]
      + .625 * (signal[i] + dot(experts.map(a => a[i]), fit.expert))))
  }
  if (market !== "Time Bazar" && market !== "Supreme Day") return baseline
  const houses = (picks.topFiveSuttas ?? picks.suttas).slice(0, 5).map(s => s.sutta)
  return top40(rerank([included, ...experts,
    digits.map(d => Number(picks.presentDigits.every(i => d.includes(i)))),
    digits.map(d => Number(picks.absentDigits.every(i => !d.includes(i)))),
    sutta.map(s => Number(houses.includes(s))),
    digits.map(d => Number(d.length === 2)), digits.map(d => Number(d.length === 1)),
  ], fit[market]))
}
