import fit from "./additional-dp-fit.json"
import { DAY_MARKETS, NIGHT_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import { historicalCutoffISO } from "./prediction-contract"

type Stage = "open" | "close" | "after"
type Histories = Readonly<Record<string, readonly PanelRecord[]>>
const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]
const dayMs = 86400000
const roles = Array.from({ length: 10 }, (_, repeated) =>
  Array.from({ length: 10 }, (_, single) => ({ repeated, single })))
  .flat().filter(pair => pair.repeated !== pair.single)
const indices = new Map(roles.map(({ repeated, single }, i) =>
  [[repeated, repeated, single].sort((a,b) => (a || 10) - (b || 10)).join(""), i]))
const older: Record<string, string> = fit.olderOpen
const weights: Record<Stage, Record<string, number[]>> = fit

function openScores(market: string, target: string, histories: Histories, beta: number[]) {
  const scores = new Float64Array(90)
  const cutoff = historicalCutoffISO(target).replaceAll("-", "")
  const now = Date.parse(target)
  for (const name of markets) {
    const local = name === market
    function add(index: number, age: number) {
      if (age <= 0 || age > 1095) return
      for (let k = 0; k < 3; k++) {
        if (age > (k+1)*365) continue
        scores[index] += beta[3*k+1]
        if (local) scores[index] += beta[3*k] + (age % 7 === 0 ? beta[3*k+2] : 0)
      }
    }
    for (const row of histories[name] ?? []) {
      const index = indices.get(row.openPanel)
      const day = getRecordISODate(row)
      if (index !== undefined && day) add(index, (now-Date.parse(day))/dayMs)
    }
    // Only YYYYMMDDppp entries strictly older than the chart's 28-month window.
    const archive = older[name] ?? ""
    for (let i = 0; i < archive.length; i += 11) {
      const d = archive.slice(i, i+8)
      if (d >= cutoff) break
      const index = indices.get(archive.slice(i+8, i+11))
      const date = Date.UTC(+d.slice(0,4), +d.slice(4,6)-1, +d.slice(6))
      if (index !== undefined) add(index, (now-date)/dayMs)
    }
  }
  return scores
}

function closeScores(market: string, target: string, histories: Histories, beta: number[]) {
  const now = Date.parse(target)
  const counts = Array.from({ length: 3 }, () => new Int32Array(4*90))
  const night = NIGHT_MARKETS.includes(market)
  for (const name of markets) {
    const group = name === market ? 0 : NIGHT_MARKETS.includes(name) === night ? 1 : 2
    for (const row of histories[name] ?? []) {
      const i = indices.get(row.closePanel)
      if (i === undefined) continue
      const day = getRecordISODate(row)
      if (!day) continue
      const age = (now-Date.parse(day))/dayMs
      if (age <= 0 || age > 90) continue
      if (age <= 1) counts[group][i]++
      if (age <= 7) counts[group][90+i]++
      if (age <= 30) counts[group][180+i]++
      counts[group][270+i]++
    }
  }
  const [own, same, cross] = counts
  const scores = new Float64Array(90)
  for (let w = 0; w < 4; w++) {
    const doubles = new Int32Array(10), singles = new Int32Array(10)
    roles.forEach(({ repeated, single }, i) => {
      const j = 90*w+i
      scores[i] += beta[6+w]*same[j] + beta[10+w]*cross[j]
      doubles[repeated] += same[j]+cross[j]
      singles[single] += same[j]+cross[j]
    })
    if (w !== 1 && w !== 2) continue
    const b = (w-1)*3
    roles.forEach(({ repeated, single }, i) => {
      const j = 90*w+i
      scores[i] += beta[b]*doubles[repeated] + beta[b+1]*singles[single]
      if (own[j]) scores[i] += beta[b+2]*(same[j]-cross[j])
    })
  }
  return scores
}

/** Input histories are the validated, date-bounded V2 charts. Preserve retained panel order. */
export function adjustAdditionalDp(stage: Stage, market: string, target: string, histories: Histories,
  top: string[], original: string[], full: string[]) {
  const beta = weights[stage][target.slice(0,7) > "2026-12" ? "2026-12" : target.slice(0,7)]
  if (!beta || !markets.includes(market) || original.length !== 20) return original
  const scores = stage === "open" ? openScores(market, target, histories, beta)
    : closeScores(market, target, histories, beta)
  const order = [...new Set([...original, ...full])].filter(p => indices.has(p) && !top.includes(p))
  const value = (p: string) => scores[indices.get(p)!]
  order.sort((a,b) => value(b)-value(a))
  const cap = stage === "open" ? 1 : 2
  const entrants = order.slice(0,20).filter(p => !original.includes(p)).slice(0,cap)
  const removed = order.slice(20).filter(p => original.includes(p)).reverse().slice(0,cap)
  if (!entrants.length || removed.length !== entrants.length) return original
  return [...original.filter(p => !removed.includes(p)), ...entrants]
}
