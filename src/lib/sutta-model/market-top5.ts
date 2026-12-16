import { getRecordISODate, type PanelRecord } from "../db"
import type { SuttaPick } from "./types"

// Positive Top 5 changes only in the Dec 1–15 replay. V1 uses the same
// Close ranking in both phases. V2 only uses adjusted for a full Open.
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

// Both models must exclude the incoming digit before either swap is applied.
// Keep the original score and rating at each position, including ranks 6–10.
export function recoverFive(
  version: Version, market: string, side: "open" | "close", picks: SuttaPick[],
  peerRanking: () => SuttaPick[] | undefined,
) {
  if (picks.length !== 10) return picks
  const order = picks.map(p => p.sutta)
  let remove: number, promote: number
  if (side === "open" && market === (version === "v1" ? "Madhur Day" : "Supreme Day")) {
    remove = 4
    promote = 9
  } else if (side === "close" && market === "Kalyan Night") {
    remove = order.indexOf(version === "v1" ? 2 : 6)
    promote = order.indexOf(1)
    if (remove < 0 || remove >= 5 || promote < 5) return picks
  } else {
    return picks
  }
  const peer = peerRanking()
  if (peer?.length !== 10 || peer.slice(0, 5).some(p => p.sutta === order[promote])) return picks
  const outgoing = order[remove]
  order[remove] = order[promote]
  order[promote] = outgoing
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
