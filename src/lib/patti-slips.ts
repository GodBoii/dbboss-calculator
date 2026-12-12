import { formatRandomBetForCopy } from "./bet-copy-format"
import { ALL_PANELS, calculateSutta, isDoublePanel, isTriple } from "./predictor/panel-utils"

type PanelLine = { kind: "SP" | "DP"; stake: number; panels: string[] }
type SuttaHouse = { readonly sutta: number; readonly sp: readonly string[]; readonly dp: readonly string[] }

export type PattiSlip = { number: number; total: number; panelCount: number; lines: PanelLine[] }
export type PattiStakeGroup = Pick<PanelLine, "kind" | "stake"> & { houses: readonly (readonly string[])[] }

export const MAX_PATTI_AMOUNT = Math.floor(Number.MAX_SAFE_INTEGER / 200)

const panelGroups = Array.from({ length: 10 }, (_, sutta) => ({ sutta, sp: new Array<string>(), dp: new Array<string>() }))
for (const panel of ALL_PANELS) {
  if (isTriple(panel)) continue
  const house = panelGroups[calculateSutta(panel)]
  house[isDoublePanel(panel) ? "dp" : "sp"].push(panel)
}
export const PATTI_HOUSES: readonly SuttaHouse[] = panelGroups

export function netPaise(payout: number, total: number, commission: 8 | 10) {
  return 100 * payout - (100 - commission) * total
}

function shuffled<T>(entries: readonly T[], random: () => number): T[] {
  const result = [...entries]
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1))
    const value = result[index]
    result[index] = result[swap]
    result[swap] = value
  }
  return result
}

export function buildPattiSlipsFromGroups(groups: readonly PattiStakeGroup[], bookieCount: number, random = Math.random): PattiSlip[] {
  const panelCount = groups.reduce((count, group) => count + group.houses.reduce((sum, house) => sum + house.length, 0), 0)
  if (!Number.isInteger(bookieCount) || bookieCount < 1 || bookieCount > panelCount) {
    throw new Error("Invalid number of bookies.")
  }

  const slips = Array.from({ length: bookieCount }, (_, index): PattiSlip => ({
    number: index + 1, total: 0, panelCount: 0, lines: [],
  }))
  const targets = shuffled(slips, random)
  let cursor = 0
  for (const { kind, stake, houses } of groups) {
    const lines = targets.map((): PanelLine => ({ kind, stake, panels: [] }))
    for (const house of shuffled(houses, random)) {
      for (const panel of shuffled(house, random)) {
        lines[cursor % bookieCount].panels.push(panel)
        cursor++
      }
    }
    lines.forEach((line, index) => {
      if (!line.panels.length) return
      const slip = targets[index]
      const panels = shuffled(line.panels, random)
      slip.lines.push({ ...line, panels })
      slip.panelCount += panels.length
      slip.total += panels.length * stake
    })
  }
  return slips
}

export function formatPattiSlip(slip: PattiSlip, market: string, side: string, date: string) {
  return [
    `${market} ${side}\n${date}`,
    ...slip.lines.map(({ panels, stake }) =>
      `${formatRandomBetForCopy(panels.join("-"), 4)} - ₹${stake} se ${panels.length} pana`,
    ),
    `Total - ₹${slip.total}`,
  ].join("\n\n")
}
