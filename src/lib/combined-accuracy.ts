import { getRecordISODate, type PanelRecord } from "./db"
import { buildCombinedAnalysis, type CombinedAnalysis } from "./combined-prediction"
import { buildJodis } from "./sutta-model/production"
import { ALL_PANELS, calculateSutta } from "./predictor/panel-utils"
import { suttaRanking } from "./sutta-model/top5"
import { createReplayPool } from "./backtest"

type PanelPhase = "open" | "close" | "adjustedClose"
type HitMetric = { hits: number; accuracy: number; label: string }
const panelPhases: PanelPhase[] = ["open", "close", "adjustedClose"]

export interface CombinedSuttaAccuracy {
  drawsTested: number
  startDate: string
  endDate: string
  open: { hits: number; accuracy: number; label: string }
  close: { hits: number; accuracy: number; label: string }
  adjustedClose: { hits: number; accuracy: number; label: string }
  jodi: { hits: number; accuracy: number; label: string }
  adjustedJodi: { hits: number; accuracy: number; label: string }
  panelShortlist40: Record<PanelPhase, HitMetric>
  digitPairs: { present: HitMetric; absent: HitMetric; joint: HitMetric }
  specialistAccuracy: Record<PanelPhase, { sp: HitMetric; dp: HitMetric }>
}

export function buildCombinedSuttaAccuracy(
  market: string, records: PanelRecord[], allMarkets: Record<string, PanelRecord[]>, count: number,
  knownCache = new Map<string, CombinedAnalysis>(),
  adjustedOpenInput: "panel" | "sutta" = "panel",
): CombinedSuttaAccuracy | null {
  const legal = new Set(ALL_PANELS)
  const dated = records.map((record) => ({ record, date: getRecordISODate(record) }))
    .filter((row): row is { record: PanelRecord; date: string } => row.date !== null && legal.has(row.record.openPanel) && legal.has(row.record.closePanel))
    .sort((a, b) => a.date.localeCompare(b.date))
  const endDate = dated.at(-1)?.date
  if (!endDate) return null
  const startDate = new Date(Date.parse(`${endDate}T12:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10)
  const totals = { open: 0, close: 0, adjustedClose: 0, jodi: 0, adjustedJodi: 0 }
  const correct = { ...totals }
  const panelHits = { open: 0, close: 0, adjustedClose: 0 }
  const pairHits = { present: 0, absent: 0, joint: 0 }
  const counters = () => ({ sp: { hits: 0, draws: 0 }, dp: { hits: 0, draws: 0 } })
  const specialists = { open: counters(), close: counters(), adjustedClose: counters() }
  const keys = ["open", "close", "adjustedClose", "jodi", "adjustedJodi"] as const
  const poolBefore = createReplayPool(market, allMarkets)
  for (const { record, date } of dated) {
    if (date < startDate) continue
    const prior = dated.filter((row) => row.date < date).map((row) => row.record)
    if (prior.length < 180) continue
    const priorMarkets = poolBefore(date, prior)
    const target = new Date(`${date}T12:00:00+05:30`)
    const options = { suttaCount: count }
    const pre = buildCombinedAnalysis(market, prior, priorMarkets, target, null, null, options)
    const known = knownCache.get(date) ?? buildCombinedAnalysis(market, prior, priorMarkets, target, record.openSutta, record.openPanel, options)
    const actualOpen = calculateSutta(record.openPanel), actualClose = calculateSutta(record.closePanel)
    const adjusted = adjustedOpenInput === "sutta"
      ? buildCombinedAnalysis(market, prior, priorMarkets, target, actualOpen, null, options)
      : known
    if (pre.status !== "ready" || known.status !== "ready" || adjusted.status !== "ready") continue
    // The joint-pair study counts each panel once, before Open is revealed.
    for (const side of ["open", "close"] as const) {
      const panel = side === "open" ? record.openPanel : record.closePanel
      const present = pre[side].presentDigits.every(d => panel.includes(String(d)))
      const absent = pre[side].absentDigits.every(d => !panel.includes(String(d)))
      if (present) pairHits.present++
      if (absent) pairHits.absent++
      if (present && absent) pairHits.joint++
    }
    if (pre.prediction.panelShortlist40?.open.includes(record.openPanel)) panelHits.open++
    if (pre.prediction.panelShortlist40?.close.includes(record.closePanel)) panelHits.close++
    if (known.prediction.panelShortlist40?.close.includes(record.closePanel)) panelHits.adjustedClose++
    const copies = {
      open: { actual: record.openPanel, picks: pre.prediction.additionalPanelPicks?.open },
      close: { actual: record.closePanel, picks: pre.prediction.additionalPanelPicks?.close },
      adjustedClose: { actual: record.closePanel, picks: known.prediction.additionalPanelPicks?.close },
    }
    for (const phase of panelPhases) {
      const { actual, picks } = copies[phase]
      const kind = new Set(actual).size
      if (!picks || kind === 1) continue
      const key = kind === 2 ? "dp" : "sp"
      const counter = specialists[phase][key]
      counter.draws++
      counter.hits += Number(picks[key].some(pick => pick.panel === actual))
    }
    const op = suttaRanking(pre.open, count).slice(0, count)
    const cl = suttaRanking(pre.close, count).slice(0, count)
    const adj = suttaRanking(adjusted.close, count).slice(0, count)
    const actualJodi = `${actualOpen}${actualClose}`
    const observations = { open: op.some((p) => p.sutta === actualOpen), close: cl.some((p) => p.sutta === actualClose), adjustedClose: adj.some((p) => p.sutta === actualClose), jodi: buildJodis(op, cl).includes(actualJodi), adjustedJodi: buildJodis(op, adj).includes(actualJodi) }
    for (const key of keys) { totals[key]++; if (observations[key]) correct[key]++ }
  }
  const metric = (hits: number, draws: number) => {
    const accuracy = draws ? 100 * hits / draws : 0
    return { hits, accuracy, label: `${accuracy.toFixed(1)}% (${hits}/${draws})` }
  }
  const suttaMetric = (key: keyof typeof totals) => metric(correct[key], totals[key])
  const specialistMetric = (phase: PanelPhase) => {
    const { sp, dp } = specialists[phase]
    return { sp: metric(sp.hits, sp.draws), dp: metric(dp.hits, dp.draws) }
  }
  return totals.open ? {
    drawsTested: totals.open, startDate, endDate, open: suttaMetric("open"), close: suttaMetric("close"),
    adjustedClose: suttaMetric("adjustedClose"), jodi: suttaMetric("jodi"), adjustedJodi: suttaMetric("adjustedJodi"),
    digitPairs: {
      present: metric(pairHits.present, totals.open + totals.close),
      absent: metric(pairHits.absent, totals.open + totals.close),
      joint: metric(pairHits.joint, totals.open + totals.close),
    },
    panelShortlist40: {
      open: metric(panelHits.open, totals.open), close: metric(panelHits.close, totals.close),
      adjustedClose: metric(panelHits.adjustedClose, totals.adjustedClose),
    },
    specialistAccuracy: { open: specialistMetric("open"), close: specialistMetric("close"),
      adjustedClose: specialistMetric("adjustedClose") },
  } : null
}
