import { DAY_MARKETS, NIGHT_MARKETS } from "./analysis-markets"
import { getRecordISODate, type PanelRecord } from "./db"
import { DOUBLE_PANELS } from "./predictor/panel-utils"

// rolling_dual.py exact_freq:0.3, each fit uses only earlier 2026 months.
// January starts pooled. Freeze December coefficients for later dates.
const weights: Record<string, number[]> = {
  "2026-02": [-0.006431298927017507, 0.005595588803258728, 0.004963873732478918, -0.05095030858227145, 0.000221446358987415, 0.008740573559561229],
  "2026-03": [-0.027263882913272412, 0.04472667564685223, 0.08292930060056186, -0.09526253526495149, -0.02341320932585624, -0.008994303327313493],
  "2026-04": [0.007304257522009789, 0.03406891637681484, 0.04990273087497699, -0.11624765191489275, 0.003544581091080532, -0.02540162154748427],
  "2026-05": [-0.03181688216442358, 0.013432195695860242, 0.021247828584232353, -0.16460506338564396, -0.007056023099895618, -0.023611467121582443],
  "2026-06": [-0.008985187135824987, 0.004139197411168971, 0.00420794677986712, -0.08987999754086066, 0.007265765519580289, -0.025443248139005434],
  "2026-07": [0.0004591995968168116, 0.0006444969909265928, -0.023315964133382525, -0.0792518574055972, 8.734683133094823e-05, -0.03164701768427555],
  "2026-08": [0.004777421567480652, -0.002259557352199841, -0.03160587697978718, -0.06557198762487937, 0.0069452411400544155, -0.03064495559991714],
  "2026-09": [0.008457735862567073, -0.006084491736724397, -0.038391505976313016, -0.0697021702579776, -0.0162437642169557, -0.030519341024242752],
  "2026-10": [0.0037011650699643717, -0.004857127014682389, -0.040765877746841456, -0.04505620003147056, -0.03921059212383101, -0.038500757610878934],
  "2026-11": [0.0140342790135924, -0.006665475517196064, -0.036574209611070566, -0.03994952584153913, -0.03649627411852385, -0.0437393985470617],
  "2026-12": [0.007881419303868709, -0.0026611746465438238, -0.024650463732524303, -0.04513384877485546, -0.0402663105369571, -0.048487963431900226],
}

const panels = [...DOUBLE_PANELS].sort()
const indices = new Map(panels.map((panel, i) => [panel, i]))
const markets = [...DAY_MARKETS, ...NIGHT_MARKETS]

/** Inputs are the validated histories from priorHistory and V2's additional 20. */
export function blendCloseDp(
  market: string, target: string, histories: Record<string, PanelRecord[]>,
  top: string[], original: string[], declared: boolean,
): string[] {
  if (target < "2026-01-01" || !markets.includes(market)) return original
  const fit = weights[target > "2026-12-31" ? "2026-12" : target.slice(0, 7)]
  const counts = Array.from({ length: 6 }, () => new Float64Array(panels.length))
  const time = Date.parse(target)
  for (const name of markets) {
    for (const row of histories[name] ?? []) {
      const index = indices.get(row.closePanel)
      if (index === undefined) continue
      const day = getRecordISODate(row)
      if (!day || day < "2026-01-01" || day >= target) continue
      const age = (time - Date.parse(day)) / 86400000
      if (age > 365) continue
      counts[0][index]++
      counts[1][index] += 0.5 ** (age / 90)
      counts[2][index] += 0.5 ** (age / 30)
      if (name === market) counts[3][index]++
      if (age % 7 === 0) {
        counts[4][index]++
        if (name === market) counts[5][index]++
      }
    }
  }
  const total = counts[0].reduce((sum, n) => sum + n, 0)
  if (!total) return original

  // Normalizing denominators shared by every panel cancel in rank comparisons.
  const strength = [45, 45, 30, 45, 70, 65]
  const scores = panels.map((panel, i) => {
    const pool = (counts[0][i] + 45 / panels.length) / (total + 45)
    const score = fit ? fit.reduce((sum, w, k) =>
      sum + w * (k === 0 ? Math.log(pool) : Math.log(counts[k][i] / pool + strength[k])), 0) : pool
    return { panel, score }
  })
  const frequency = scores.filter(({ panel }) => !top.includes(panel))
    .sort((a, b) => b.score - a.score).slice(0, 20).map(item => item.panel)
  if (!declared) {
    return [...new Set(original.flatMap((panel, i) => [panel, frequency[i]]))].slice(0, 20)
  }

  // Reciprocal rank fusion with one-based ranks and a fixed offset of ten.
  const consensus = new Map<string, number>()
  for (const list of [original, frequency]) {
    list.forEach((panel, i) => consensus.set(panel, (consensus.get(panel) ?? 0) + 1 / (11 + i)))
  }
  return [...consensus.keys()].sort().sort((a, b) => consensus.get(b)! - consensus.get(a)!).slice(0, 20)
}
