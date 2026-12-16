import { getRecordISODate, type PanelRecord } from "../db"
import type { SuttaPick } from "./types"

// Base market adjustments precede any comparison between the two rankings.
const routes = {
  v1: {
    open: new Set(["Kalyan", "Madhur Night", "Milan Day", "Rajdhani Day", "Rajdhani Night", "Sridevi", "Supreme Night", "Time Bazar"]),
    close: new Set(["Madhur Day", "Madhur Night", "Main Bazar", "Milan Night", "Rajdhani Day", "Rajdhani Night", "Sridevi Night", "Supreme Day", "Time Bazar"]),
  },
  v2: {
    open: new Set(["Kalyan", "Madhur Day", "Madhur Night", "Main Bazar", "Rajdhani Night", "Supreme Night", "Time Bazar"]),
    close: new Set(["Kalyan", "Madhur Day", "Madhur Night", "Main Bazar", "Milan Day", "Milan Night", "Rajdhani Day", "Sridevi", "Supreme Day", "Supreme Night", "Time Bazar"]),
    adjusted: new Set(["Kalyan", "Madhur Day", "Madhur Night", "Main Bazar", "Milan Day", "Milan Night", "Rajdhani Day", "Supreme Day", "Supreme Night", "Time Bazar"]),
  },
}

type Version = keyof typeof routes

// Ratings describe rank positions. Retain their scale when moving digits.
function reorder(picks: SuttaPick[], order: number[]) {
  return picks.map((pick, i) => ({ ...pick, sutta: order[i] }))
}

type Phase = "open" | "close" | "adjusted"
type Rule = {
  version: Version
  market: string
  phase: Phase
  overlap: number
  // Rank pairs are one-based. Digit pairs refer to the actual Suttas.
  unit: "rank" | "digit"
  swaps: [number, number][]
}

const recoveryRules: Rule[] = [
  { version: "v1", market: "Madhur Day", phase: "open", overlap: 0, unit: "rank", swaps: [[5, 10]] },
  { version: "v2", market: "Supreme Day", phase: "open", overlap: 0, unit: "rank", swaps: [[5, 10]] },
  { version: "v1", market: "Kalyan Night", phase: "close", overlap: 0, unit: "digit", swaps: [[2, 1]] },
  { version: "v2", market: "Kalyan Night", phase: "close", overlap: 0, unit: "digit", swaps: [[6, 1]] },

  { version: "v1", market: "Kalyan Night", phase: "adjusted", overlap: 1, unit: "digit", swaps: [[2, 1]] },
  { version: "v2", market: "Kalyan Night", phase: "adjusted", overlap: 1, unit: "digit", swaps: [[5, 1]] },
  { version: "v1", market: "Sridevi", phase: "close", overlap: 2, unit: "rank", swaps: [[4, 7], [5, 10]] },
  { version: "v2", market: "Sridevi", phase: "close", overlap: 3, unit: "rank", swaps: [[3, 10]] },
  { version: "v2", market: "Sridevi", phase: "adjusted", overlap: 1, unit: "rank", swaps: [[2, 10]] },
  { version: "v2", market: "Sridevi Night", phase: "close", overlap: 2, unit: "rank", swaps: [[3, 6], [4, 8]] },
  { version: "v2", market: "Kalyan Night", phase: "open", overlap: 2, unit: "rank", swaps: [[2, 6], [4, 8]] },
  { version: "v2", market: "Milan Night", phase: "open", overlap: 2, unit: "rank", swaps: [[2, 7], [5, 8]] },
  { version: "v2", market: "Milan Night", phase: "adjusted", overlap: 4, unit: "rank", swaps: [[2, 7], [4, 10]] },
]

export function recoverFive(
  version: Version, market: string, phase: Phase, picks: SuttaPick[],
  peerRanking: () => SuttaPick[] | undefined,
) {
  const rule = recoveryRules.find(r => r.version === version && r.market === market && r.phase === phase)
  if (!rule || picks.length !== 10) return picks
  const order = picks.map(p => p.sutta)
  const position = (value: number) => rule.unit === "rank" ? value - 1 : order.indexOf(value)
  const moves = rule.swaps.map(([out, incoming]) => [position(out), position(incoming)])
  if (moves.some(([i, j]) => i < 0 || i >= 5 || j < 5 || j >= 10)) return picks

  // Check the complete group against both original rankings before changing either list.
  const peer = peerRanking()
  if (peer?.length !== 10) return picks
  const other = new Set(peer.slice(0, 5).map(p => p.sutta))
  if (order.slice(0, 5).filter(d => other.has(d)).length < rule.overlap) return picks
  if (moves.some(([, j]) => other.has(order[j]))) return picks
  for (const [i, j] of moves) {
    const outgoing = order[i]
    order[i] = order[j]
    order[j] = outgoing
  }
  return reorder(picks, order)
}

export function marketOpenFive(version: Version, market: string, picks: SuttaPick[]) {
  if (picks.length !== 10 || !routes[version].open.has(market)) return picks
  const positions = version === "v1" ? [0, 3, 4, 7, 8, 1, 2, 5, 6, 9] : [0, 1, 7, 3, 4, 5, 6, 2, 8, 9]
  return reorder(picks, positions.map(i => picks[i].sutta))
}

function standardized(values: number[]) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
  return values.map(v => Math.max(-3, Math.min(3, (v - mean) / (Math.sqrt(variance) + 1e-5))))
}

export function marketCloseFive(
  version: Version, market: string, picks: SuttaPick[], records: PanelRecord[], target: string, fullOpen: boolean,
) {
  const enabled = fullOpen && version === "v2" ? routes.v2.adjusted : routes[version].close
  if (picks.length !== 10 || !enabled.has(market)) return picks
  const span = version === "v1" ? 3 : 5
  const panels = new Map<string, string>()
  for (const row of records) {
    const date = getRecordISODate(row)
    if (date && date < target && /^\d{3}$/.test(row.openPanel) && /^\d{3}$/.test(row.closePanel)) {
      panels.set(date, row.closePanel)
    }
  }
  if (panels.size < span) return picks
  const counts = Array<number>(10).fill(0)
  for (const date of [...panels.keys()].sort().slice(-span)) {
    for (const digit of new Set(panels.get(date))) counts[Number(digit)]++
  }
  const ranks = Array<number>(10)
  picks.forEach(({ sutta }, i) => { ranks[sutta] = -i })
  const frequency = standardized(counts)
  const scores = standardized(ranks).map((v, i) => v - 2 * frequency[i])
  const order = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b)
  return reorder(picks, order)
}
