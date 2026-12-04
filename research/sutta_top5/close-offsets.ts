type Draw = { date: string; open: number; close: number }
type Side = "close" | "open"
type Histogram = { close: number[]; open: number[]; draws: number }

const DIGITS = Array.from({ length: 10 }, (_, digit) => digit)

function emptyHistogram(): Histogram {
  return { close: Array<number>(10).fill(0), open: Array<number>(10).fill(0), draws: 0 }
}

function delta(outcome: number, reference: number) {
  return (outcome - reference + 10) % 10
}

function countOffsets(histogram: Histogram, history: readonly Draw[], lag: number, cutoff: string, target: string) {
  for (let i = lag; i < history.length; i++) {
    const outcome = history[i]
    if (outcome.date >= target) break
    if (outcome.date < cutoff) continue
    const reference = history[i - lag]
    histogram.close[delta(outcome.close, reference.close)]++
    histogram.open[delta(outcome.close, reference.open)]++
    histogram.draws++
  }
}

/** Histories contain completed draws, each in ascending ISO date order. */
export function rankCloseOffsets(
  localHistory: readonly Draw[], pooledHistories: readonly (readonly Draw[])[],
  target: string, baselineOrder: readonly number[],
): number[] | null {
  const oldest = new Date(Date.parse(`${target}T00:00:00Z`) - 730 * 86_400_000).toISOString().slice(0, 10)
  const local = localHistory.filter(row => row.date >= oldest && row.date < target)
  const last = local.at(-1)
  const seventh = local.at(-7)
  if (!last || !seventh) return null

  const firstPool = emptyHistogram()
  const seventhPool = emptyHistogram()
  for (const history of pooledHistories) {
    countOffsets(firstPool, history, 1, oldest, target)
    countOffsets(seventhPool, history, 7, oldest, target)
  }
  if (!seventhPool.draws) return null
  const seventhLocal = emptyHistogram()
  countOffsets(seventhLocal, local, 7, oldest, target)
  const paired = (digit: number, side: Side) => {
    const previous = delta(digit, last[side])
    const distant = delta(digit, seventh[side])
    const previousRate = (firstPool[side][previous] + 5) / (firstPool.draws + 50)
    const distantPrior = (seventhPool[side][distant] + 5) / (seventhPool.draws + 50)
    const distantRate = (seventhLocal[side][distant] + 500 * distantPrior) / (seventhLocal.draws + 500)
    return { previousRate, distantRate }
  }
  const positions = new Map(baselineOrder.map((digit, index) => [digit, index]))
  return DIGITS.map(digit => {
    const close = paired(digit, "close")
    const open = paired(digit, "open")
    const previous = 0.75 * close.previousRate + 0.25 * open.previousRate
    const distant = 0.75 * close.distantRate + 0.25 * open.distantRate
    return { digit, score: (previous + distant) / 2 }
  }).sort((a, b) => b.score - a.score ||
    (positions.get(a.digit) ?? a.digit) - (positions.get(b.digit) ?? b.digit))
    .map(row => row.digit)
}
