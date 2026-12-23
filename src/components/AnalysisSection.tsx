"use client"

import { useState, useCallback, useMemo, useRef, useEffect } from "react"
import { matchesCloseDpPattern, panelTypeDisplay } from "@/lib/panel-type-display"
import {
  analyzeMarket,
  computeJodiAnalysis,
  buildContextFromResult,
  calculateSutta,
  type PredictionResult,
  type JodiAnalysis,
} from "@/lib/predictor"
import {
  buildAbsentDigitsPredictionFromPanels,
  type AbsentDigitSidePrediction,
} from "@/lib/absent-digits"
import {
  buildPresentDigitsPredictionFromPanels,
  type PresentDigitSidePrediction,
} from "@/lib/present-digits"
import { getRecordISODate, type PanelRecord } from "@/lib/db"
import {
  buildCloseSuttaRanking,
  buildJodis,
  buildOpenSuttaRanking,
} from "@/lib/sutta-model"
import { AnalysisTabs } from "./analysis/AnalysisTabs"
import { BetCopyDesk } from "./analysis/BetCopyDesk"
import { ConfidenceBadge } from "./analysis/AnalysisWidgets"
import { getVerifiedDpCalls } from "@/lib/verified-dp-call"
import { formatRandomBetForCopy } from "@/lib/bet-copy-format"
import { HistorySyncError, loadAnalysisHistory } from "@/lib/analysis-history"
import type { MarketResultAvailability } from "@/lib/result-availability"
import { DAY_MARKETS, NIGHT_MARKETS, POOLED_ANALYSIS_MARKETS } from "@/lib/analysis-markets"
import { indiaHour, indiaISODate, indiaNoon } from "@/lib/india-time"
import { completedDrawOn, historyBeforeDraw, isPreOpenRun, offsetDrawDate, readDailyPicks, saveDailyPicks } from "@/lib/analysis-draw"
import { nextExpectedMarketDate } from "@/lib/market-history-freshness"
import { canonicalPanel } from "@/lib/predictor/panel-utils"
import { improveJodiClosePicks } from "@/lib/predictor/jodi-close-picks"
import { useAnalysisMetrics } from "@/hooks/useAnalysisMetrics"
import { SUTTA_MODEL_VERSION } from "@/lib/app-version"
import { IMPROVED_SUTTA_COUNT, suttaRanking } from "@/lib/sutta-model/top5"
import { v1TopFiveRanking } from "@/lib/sutta-model/production"
import { useCombinedAnalysis } from "@/hooks/useCombinedAnalysis"
import type { AnalysisVersion } from "@/lib/combined-prediction"
import { AnalysisVersionSelector } from "./analysis/AnalysisVersionSelector"
import { MegaAnalysis } from "./analysis/MegaAnalysis"

type LoadingState = "idle" | "fetching" | "done" | "error"

function AvoidDigitColumn({
  label,
  prediction,
}: {
  label: string
  prediction: AbsentDigitSidePrediction | null
}) {
  if (!prediction) {
    return (
      <div className="avoid-digit-column avoid-digit-column--blocked">
        <div className="avoid-digit-column-head">
          <span className="avoid-digit-label">{label}</span>
          <span className="avoid-digit-meta avoid-digit-meta--blocked">
            Insufficient history
          </span>
        </div>
        <p className="avoid-digit-status">
          At least 180 completed draws are required.
        </p>
      </div>
    )
  }

  const isCallable = prediction.status === "CALL"
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`

  return (
    <div className={`avoid-digit-column ${isCallable ? "avoid-digit-column--call" : "avoid-digit-column--blocked"}`}>
      <div className="avoid-digit-column-head">
        <span className="avoid-digit-label">{label}</span>
        <span className={`avoid-digit-meta ${isCallable ? "avoid-digit-meta--call" : "avoid-digit-meta--blocked"}`}>
          {isCallable ? "Research gate passed" : "No safe call"}
        </span>
      </div>
      <div className="avoid-digit-row">
        {prediction.candidateAvoidDigits.map((digit) => (
          <div key={`${label}-${digit}`} className="avoid-digit-chip">
            <span className="avoid-digit-number">{digit}</span>
          </div>
        ))}
      </div>
      <p className="digit-panel-summary">
        Recent accuracy {percent(prediction.historicalReliability)}
        <span aria-hidden="true"> · </span>
        {prediction.reliabilitySample} draws
      </p>
    </div>
  )
}

function PresentDigitColumn({
  label,
  prediction,
}: {
  label: string
  prediction: PresentDigitSidePrediction | null
}) {
  if (!prediction) {
    return (
      <div className="avoid-digit-column avoid-digit-column--blocked">
        <div className="avoid-digit-column-head">
          <span className="avoid-digit-label">{label}</span>
          <span className="avoid-digit-meta avoid-digit-meta--blocked">Insufficient history</span>
        </div>
        <p className="avoid-digit-status">At least 180 completed draws are required.</p>
      </div>
    )
  }

  const targetReached = prediction.status === "TARGET_REACHED"
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`

  return (
    <div className={`avoid-digit-column ${targetReached ? "avoid-digit-column--call" : "avoid-digit-column--blocked"}`}>
      <div className="avoid-digit-column-head">
        <span className="avoid-digit-label">{label}</span>
        <span className={`avoid-digit-meta ${targetReached ? "avoid-digit-meta--call" : "avoid-digit-meta--blocked"}`}>
          {targetReached ? "Target gate passed" : "Research only"}
        </span>
      </div>
      <div className="avoid-digit-row">
        {prediction.predictedDigits.map((digit) => (
          <div key={`${label}-present-${digit}`} className="avoid-digit-chip present-digit-chip">
            <span className="avoid-digit-number">{digit}</span>
          </div>
        ))}
      </div>
      <p className="digit-panel-summary">
        Recent accuracy {percent(prediction.historicalReliability)}
        <span aria-hidden="true"> · </span>
        {prediction.reliabilitySample} draws
      </p>
    </div>
  )
}
// ─── Component ────────────────────────────────────────────────────────────────
type Session = "day" | "night"
type DigitPanelMode = "present" | "absent" | "single"
const drawDateLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })

export default function AnalysisSection() {
  const [mega, setMega] = useState(false)
  return (
    <section className="analysis-section">
      <div className="analysis-version-buttons analysis-version-control" role="group" aria-label="Analysis mode">
        <button aria-pressed={!mega} onClick={() => setMega(false)}><strong>Single market</strong></button>
        <button aria-pressed={mega} onClick={() => setMega(true)}><strong>Mega Analysis</strong></button>
      </div>
      <div hidden={mega}><SingleMarketAnalysis /></div>
      {mega && <MegaAnalysis />}
    </section>
  )
}

function SingleMarketAnalysis() {
  const verifiedDpCalls = getVerifiedDpCalls()
  // Auto-detect session: night if hour >= 18 (6pm IST)
  const defaultSession: Session = (() => {
    const h = indiaHour()
    return h >= 18 || h < 6 ? "night" : "day"
  })()

  const [session, setSession] = useState<Session>(defaultSession)
  const [selectedMarket, setSelectedMarket] = useState<string>(
    defaultSession === "night" ? "Main Bazar" : "Kalyan"
  )
  const [loadingState, setLoadingState] = useState<LoadingState>("idle")
  const [marketPickerExpanded, setMarketPickerExpanded] = useState(true)
  const [analysisInput, setAnalysisInput] = useState<Pick<PredictionResult, "market" | "analysisDateISO"> | null>(null)
  const [analysisVersion, setAnalysisVersion] = useState<AnalysisVersion>("v2")
  const [errorMsg, setErrorMsg] = useState("")
  const [activeTab, setActiveTab] = useState<"picks" | "stats" | "intel">("picks")
  const [picksSubTab, setPicksSubTab] = useState<"open" | "close" | "jodi">("open")
  const [suttaSignalView, setSuttaSignalView] = useState<"open" | "close">("open")
  const [digitPanelMode, setDigitPanelMode] = useState<DigitPanelMode>("present")
  const [suttaCopyExpanded, setSuttaCopyExpanded] = useState(false)
  const [copyCount, setCopyCount] = useState(IMPROVED_SUTTA_COUNT)
  const [openSuttaInput, setOpenSuttaInput] = useState<number | null>(null)
  const [openPanelInput, setOpenPanelInput] = useState("")
  const [loadedHistories, setLoadedHistories] = useState<Record<string, PanelRecord[]>>({})
  const [today, setToday] = useState(() => indiaISODate())
  const [drawSelection, setDrawSelection] = useState<{ today: string; target: string } | null>(null)
  const [dailyPicks, setDailyPicks] = useState<{
    market: string; date: string; version: AnalysisVersion; snapshot: Awaited<ReturnType<typeof readDailyPicks>>
  } | null>(null)
  useEffect(() => {
    const nextMidnight = Date.parse(`${today}T00:00:00+05:30`) + 86_400_000
    const timer = window.setTimeout(() => {
      setToday(indiaISODate())
      setOpenSuttaInput(null)
      setOpenPanelInput("")
    }, Math.max(0, nextMidnight - Date.now()))
    return () => window.clearTimeout(timer)
  }, [today])
  const marketHistory = useMemo(() => loadedHistories[selectedMarket] ?? [], [loadedHistories, selectedMarket])
  const yesterday = offsetDrawDate(today, -1)
  const todayResult = analysisInput ? completedDrawOn(marketHistory, today) : null
  const nextDrawDate = todayResult ? nextExpectedMarketDate(marketHistory, today, true) : null
  const target = drawSelection?.today === today ? drawSelection.target : today
  const targetResult = target === today ? todayResult : completedDrawOn(marketHistory, target)
  const replayDate = analysisInput && (target === yesterday || (target === today && todayResult)) ? target : null
  const publishedOpenPanel = canonicalPanel(marketHistory.findLast(row => getRecordISODate(row) === target)?.openPanel ?? null)
  const knownOpenPanel = !replayDate && openSuttaInput !== null ? canonicalPanel(openPanelInput) : publishedOpenPanel
  const knownOpenSutta = !replayDate && openSuttaInput !== null ? openSuttaInput : knownOpenPanel ? calculateSutta(knownOpenPanel) : null
  const loadedPicks = dailyPicks?.market === selectedMarket && dailyPicks.date === replayDate && dailyPicks.version === analysisVersion
    ? dailyPicks : null
  const loadingSavedPicks = replayDate !== null && loadedPicks === null
  const savedPicks = loadedPicks?.snapshot
  useEffect(() => {
    if (!replayDate) return
    let active = true
    void readDailyPicks(selectedMarket, replayDate, analysisVersion).then(snapshot => {
      if (active) setDailyPicks({ market: selectedMarket, date: replayDate, version: analysisVersion, snapshot })
    })
    return () => { active = false }
  }, [selectedMarket, replayDate, analysisVersion])
  const savedV1 = savedPicks?.version === "v1" ? savedPicks : null
  const savedV2 = savedPicks?.version === "v2" ? savedPicks : null
  const allMarketsRecords = useMemo(() => replayDate ? historyBeforeDraw(loadedHistories, replayDate) : loadedHistories,
    [loadedHistories, replayDate])
  const cachedRecords = useMemo(() => allMarketsRecords[selectedMarket] ?? [], [allMarketsRecords, selectedMarket])
  const predictionInput = useMemo(() => {
    if (!analysisInput || loadingSavedPicks) return null
    const requestedAt = new Date(analysisInput.analysisDateISO)
    const analysisDateISO = !replayDate && indiaISODate(requestedAt) === target
      ? analysisInput.analysisDateISO : indiaNoon(target).toISOString()
    return { market: analysisInput.market, analysisDateISO, useMarketCalendar: false }
  }, [analysisInput, loadingSavedPicks, replayDate, target])
  const baseResult = useMemo(() => analysisVersion === "v1"
    ? savedV1?.prediction ?? (predictionInput
      ? analyzeMarket(predictionInput.market, cachedRecords, allMarketsRecords, new Date(predictionInput.analysisDateISO), {
          useMarketCalendar: predictionInput.useMarketCalendar,
        })
      : null)
    : null, [analysisVersion, savedV1, predictionInput, cachedRecords, allMarketsRecords])
  const combinedState = useCombinedAnalysis(analysisVersion, predictionInput, cachedRecords, allMarketsRecords,
    replayDate ? null : knownOpenSutta, replayDate ? null : knownOpenPanel, copyCount,
    digitPanelMode === "single" && !savedV2?.digits, replayDate ? publishedOpenPanel : null)
  const combined = savedV2?.analysis ?? (combinedState.analysis?.status === "ready" ? combinedState.analysis : null)
  const updatingCombined = combinedState.pending && !savedV2
  const digitPicks = savedV2?.digits ?? combinedState.digits
  const result = analysisVersion === "v2" && combined ? combined.prediction : baseResult
  const v1Metrics = useAnalysisMetrics(analysisVersion, baseResult, cachedRecords, allMarketsRecords, copyCount)
  const backtestReport = analysisVersion === "v2" ? combinedState.backtest : v1Metrics.backtest
  const requestRef = useRef<AbortController | null>(null)
  const [historyNotice, setHistoryNotice] = useState("")
  const [marketAvailability, setMarketAvailability] = useState<MarketResultAvailability[]>([])
  useEffect(() => () => requestRef.current?.abort(), [])
  const afterOpen = replayDate ? combinedState.replayAfterOpen : combined
  const availability = marketAvailability.find(row => row.market === selectedMarket && row.date === target)
  const savedForecast = savedV2?.analysis
  const useSavedForecast = savedForecast?.knownOpenSutta === null && !savedForecast.prediction.declaredOpenPanel &&
    !!panelTypeDisplay(savedForecast.open.panelType) && !!panelTypeDisplay(savedForecast.close.panelType)
  const forecastSource = useSavedForecast ? savedForecast :
    combinedState.analysis?.status === "ready" ? combinedState.analysis : null
  const forecastPending = combinedState.pending && !useSavedForecast
  const replayClose = replayDate && publishedOpenPanel && !combinedState.pending && afterOpen?.status === "ready" &&
    afterOpen.targetDate === target && afterOpen.prediction.declaredOpenPanel === publishedOpenPanel
    ? panelTypeDisplay(afterOpen.close.panelType) : null
  const closeDpMatch = !combinedState.pending && afterOpen?.status === "ready" &&
    afterOpen.targetDate === target && afterOpen.prediction.market === selectedMarket &&
    afterOpen.prediction.declaredOpenPanel === knownOpenPanel &&
    matchesCloseDpPattern(knownOpenPanel, afterOpen.close.panelType)
  const manualOpen = !replayDate && openSuttaInput !== null
  const jodiPrediction = knownOpenSutta !== null && afterOpen?.status === "ready" && afterOpen.knownOpenSutta === knownOpenSutta &&
    afterOpen.prediction.declaredOpenPanel === knownOpenPanel ? afterOpen.prediction : null
  const jodiResult = useMemo<JodiAnalysis | null>(() => {
    if (knownOpenSutta === null) return null
    const base = analysisVersion === "v2" ? jodiPrediction : baseResult
    if (!base) return null
    const prior = cachedRecords.filter(row => {
      const date = getRecordISODate(row)
      return date !== null && date < target
    })
    const date = indiaNoon(target)
    const contextResult = base.analysisAsOfISO
      ? analyzeMarket(base.market, prior, allMarketsRecords, date, { knownOpenPanel: null })
      : base
    if (!contextResult) return null
    const analysis = computeJodiAnalysis(knownOpenSutta, knownOpenPanel, prior,
      buildContextFromResult(contextResult), contextResult.closeDpKindContext, { includeFullPanelOrder: analysisVersion === "v1" })
    if (analysisVersion === "v1") {
      return improveJodiClosePicks(analysis, base.market, prior, allMarketsRecords, date)
    }
    return {
      ...analysis, adjustedClosePicks: base.closePicks, adjustedClosePanelPicks: base.closePanelPicks,
      adjustedCloseDpPicks: base.closeDpPicks, adjustedCloseDpDigitFocus: base.closeDpDigitFocus,
      kindPrediction: base.closeKindPrediction,
    }
  }, [analysisVersion, baseResult, cachedRecords, allMarketsRecords, jodiPrediction, knownOpenPanel, knownOpenSutta, target])

  // ── Copy helpers ─────────────────────────────────────────────────────────
  const [copyingKey, setCopyingKey] = useState<string | null>(null)

  const handleCopy = useCallback((key: string, text: string) => {
    if (!text) return
    navigator.clipboard.writeText(formatRandomBetForCopy(text)).then(() => {
      setCopyingKey(key)
      setTimeout(() => setCopyingKey(null), 1800)
    }).catch(() => {
      /* silently fail on insecure contexts */
    })
  }, [setCopyingKey])

  const retryRefresh = useRef(false)
  const fetchAndAnalyze = useCallback(
    async (forceRefresh = false) => {
      const asOf = new Date()
      setToday(indiaISODate(asOf))
      requestRef.current?.abort()
      const controller = new AbortController()
      requestRef.current = controller
      setHistoryNotice("")
      setMarketAvailability([])
      setLoadingState("fetching")
      setErrorMsg("")
      setAnalysisInput(null)
      setDrawSelection(null)
      setDailyPicks(null)
      setLoadedHistories({})
      setActiveTab("picks")
      setPicksSubTab("open")
      setOpenSuttaInput(null)
      setOpenPanelInput("")

      try {
        const snapshot = await loadAnalysisHistory(forceRefresh, controller.signal, selectedMarket, asOf)
        if (requestRef.current !== controller) return
        const allMarketsRecords = snapshot.histories
        const records = allMarketsRecords[selectedMarket]
        if (!records.length) throw new Error("Not enough data to generate predictions.")
        setHistoryNotice(snapshot.notice)
        setMarketAvailability(snapshot.availability)
        setLoadedHistories(allMarketsRecords)
        setAnalysisInput({ market: selectedMarket, analysisDateISO: asOf.toISOString() })
        setMarketPickerExpanded(false)
        setLoadingState("done")
      } catch (err) {
        if (controller.signal.aborted || requestRef.current !== controller) return
        if (err instanceof HistorySyncError) setMarketAvailability(err.availability)
        const msg = err instanceof Error ? err.message : "Unknown error"
        setErrorMsg(msg)
        retryRefresh.current = forceRefresh
        setLoadingState("error")
      }
    },
    [selectedMarket]
  )

  // ─── Helpers ────────────────────────────────────────────────────────────────
  const getTemporalBadgeColor = (mode: string) => {
    if (mode === "Payday") return "temporal-payday"
    if (mode === "Month-End") return "temporal-monthend"
    return "temporal-normal"
  }

  const getScoreColor = (score: number) => {
    if (score >= 70) return "#4ade80"   // green
    if (score >= 60) return "#60a5fa"   // blue
    if (score >= 50) return "#facc15"   // yellow
    return "#f87171"                     // red
  }

  const pct = (value: number, total: number) => {
    if (!total) return "0.0%"
    return `${((value / total) * 100).toFixed(1)}%`
  }
  const dpPrecision = (correct: number, predicted: number) => {
    if (!predicted) return "No DP calls"
    return `${pct(correct, predicted)} (${correct}/${predicted})`
  }

  const haptic = (ms = 8) => {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(ms)
  }

  const switchSession = (s: Session) => {
    requestRef.current?.abort()
    haptic()
    setSession(s)
    setHistoryNotice("")
    setMarketAvailability([])
    setSelectedMarket(s === "day" ? "Kalyan" : "Main Bazar")
    setAnalysisInput(null)
    setLoadedHistories({})
    setDrawSelection(null)
    setActiveTab("picks")
    setPicksSubTab("open")
    setLoadingState("idle")
  }

  const activeMarkets = session === "day" ? DAY_MARKETS : NIGHT_MARKETS
  const isNight = session === "night"
  const isBusy = loadingState === "fetching" || loadingSavedPicks || (combinedState.pending && !combined)
  const usesSharedDefaults = !POOLED_ANALYSIS_MARKETS.includes(selectedMarket)
  const openRanking = useMemo(
    () => savedV1?.openSuttas ?? (analysisVersion === "v2" ? combined ? suttaRanking(combined.open, copyCount) : [] : result
      ? buildOpenSuttaRanking(
          result.openPicks,
          result.openSuttaDroughts,
          cachedRecords,
          selectedMarket,
          new Date(result.analysisDateISO),
          allMarketsRecords,
        )
      : []),
    [savedV1, analysisVersion, combined, copyCount, result, cachedRecords, selectedMarket, allMarketsRecords],
  )
  const closeRanking = useMemo(
    () => savedV1?.closeSuttas ?? (analysisVersion === "v2" ? combined ? suttaRanking(combined.close, copyCount) : [] : result
      ? buildCloseSuttaRanking(
          !replayDate && jodiResult ? jodiResult.adjustedClosePicks : result.closePicks,
          result.closeSuttaDroughts,
          cachedRecords,
          selectedMarket,
          replayDate ? null : knownOpenSutta,
          allMarketsRecords,
          new Date(replayDate || knownOpenSutta === null ? result.analysisDateISO : result.analysisAsOfISO ?? result.analysisDateISO),
        )
      : []),
    [savedV1, analysisVersion, combined, copyCount, result, replayDate, jodiResult, cachedRecords, selectedMarket, knownOpenSutta, allMarketsRecords],
  )
  const v1Five = useMemo(() => {
    if (analysisVersion !== "v1" || !result) return undefined
    if (savedV1) return savedV1.topFive
    const date = indiaNoon(target)
    return {
      open: v1TopFiveRanking("open", selectedMarket, openRanking, cachedRecords, allMarketsRecords, date, false),
      close: v1TopFiveRanking("close", selectedMarket, closeRanking, cachedRecords, allMarketsRecords, date,
        !replayDate && knownOpenSutta !== null, replayDate ? null : knownOpenPanel),
    }
  }, [analysisVersion, result, savedV1, selectedMarket, openRanking, closeRanking, cachedRecords, allMarketsRecords,
    target, replayDate, knownOpenSutta, knownOpenPanel])
  const fivePicks = copyCount === IMPROVED_SUTTA_COUNT ? v1Five : undefined
  const openSuttaRanking = fivePicks?.open ?? openRanking
  const closeSuttaRanking = fivePicks?.close ?? closeRanking
  const openCopySuttas = useMemo(() => openSuttaRanking.slice(0, copyCount), [openSuttaRanking, copyCount])
  const closeCopySuttas = useMemo(() => closeSuttaRanking.slice(0, copyCount), [closeSuttaRanking, copyCount])
  const generatedJodis = useMemo(
    () => buildJodis(openCopySuttas, closeCopySuttas),
    [openCopySuttas, closeCopySuttas],
  )
  const absentDigitsPrediction = useMemo(
    () => savedV1 ? savedV1.absent : analysisVersion === "v1" && result
      ? buildAbsentDigitsPredictionFromPanels(
          selectedMarket,
          cachedRecords,
          new Date(result.analysisDateISO),
        )
      : null,
    [savedV1, analysisVersion, result, selectedMarket, cachedRecords],
  )
  const presentDigitsPrediction = useMemo(
    () => savedV1 ? savedV1.present : analysisVersion === "v1" && result
      ? buildPresentDigitsPredictionFromPanels(
          selectedMarket, cachedRecords, new Date(result.analysisDateISO),
        )
      : null,
    [savedV1, analysisVersion, result, selectedMarket, cachedRecords],
  )
  useEffect(() => {
    if (!analysisInput || replayDate || !result || result.declaredOpenPanel || openSuttaInput !== null ||
      loadingState !== "done" || (analysisVersion === "v2" && combinedState.pending)) return
    const date = indiaISODate(new Date(result.analysisDateISO))
    if (!isPreOpenRun(result.market, date, new Date(analysisInput.analysisDateISO))) return
    if (analysisVersion === "v2" && combined?.knownOpenSutta === null) {
      void saveDailyPicks(result.market, date, analysisInput.analysisDateISO, { version: "v2", analysis: combined, digits: digitPicks })
    } else if (analysisVersion === "v1") {
      void saveDailyPicks(result.market, date, analysisInput.analysisDateISO, { version: "v1", prediction: result, openSuttas: openRanking,
        closeSuttas: closeRanking, topFive: v1Five, present: presentDigitsPrediction, absent: absentDigitsPrediction })
    }
  }, [analysisInput, replayDate, result, openSuttaInput, loadingState, analysisVersion, combinedState.pending,
    combined, digitPicks, openRanking, closeRanking, v1Five, presentDigitsPrediction, absentDigitsPrediction])
  const displayedDigitMode = analysisVersion === "v1" && digitPanelMode === "single" ? "present" : digitPanelMode
  const suttaModelLabel = analysisVersion === "v2"
    ? (copyCount === IMPROVED_SUTTA_COUNT && combined?.open.topFiveSuttas ? "V2 Top 5 blend" : "V2 combined")
    : `Production v${SUTTA_MODEL_VERSION}`
  const suttaAccuracyReport = analysisVersion === "v2" ? combinedState.accuracy : v1Metrics.accuracy
  const hasKnownOpen = analysisVersion === "v2" ? combined?.knownOpenSutta != null : !replayDate && knownOpenSutta !== null
  const displayedCloseAccuracy = !hasKnownOpen
    ? suttaAccuracyReport?.close
    : suttaAccuracyReport?.adjustedClose
  const displayedJodiAccuracy = !hasKnownOpen
    ? suttaAccuracyReport?.jodi
    : suttaAccuracyReport?.adjustedJodi

  const renderSuttaSignalList = (
    label: string,
    ranking: typeof openSuttaRanking,
  ) => (
    <ol className="sutta-ranking" role="list" aria-label={label}>
      {ranking.map((prediction) => (
        <li key={prediction.sutta}>
          <span className="sr-only">Rank {prediction.rank}, digit </span>
          <strong>{prediction.sutta}</strong>
          <span className="sutta-ranking-score">
            <span className="sr-only">Score </span>{prediction.score.toFixed(1)}
          </span>
        </li>
      ))}
    </ol>
  )

  return (
    <>
      <div className="glass-panel analysis-market-panel">
        <div className="analysis-market-heading">
          <h2 className="section-title">{marketPickerExpanded ? "Market" : selectedMarket}</h2>
          {marketPickerExpanded && (
            <div className="session-toggle" role="group" aria-label="Market session">
              <button className="session-toggle-btn" aria-pressed={!isNight} onClick={() => switchSession("day")}>
                Day
              </button>
              <button className="session-toggle-btn" aria-pressed={isNight} onClick={() => switchSession("night")}>
                Night
              </button>
            </div>
          )}
          {loadingState !== "idle" && (
            <button
              type="button"
              className="analysis-market-change"
              aria-expanded={marketPickerExpanded}
              aria-controls="analysis-market-options"
              onClick={() => setMarketPickerExpanded((expanded) => !expanded)}
            >
              {marketPickerExpanded ? "Hide markets" : "Change market"}
            </button>
          )}
        </div>

        <div id="analysis-market-options" hidden={!marketPickerExpanded}>
          <div className="market-grid" role="group" aria-label="Market">
            {activeMarkets.map((market) => (
              <button
                key={market}
                id={`market-${market.replace(/\s+/g, "-").toLowerCase()}`}
                className="market-btn"
                aria-pressed={selectedMarket === market}
                onClick={() => {
                  haptic()
                  requestRef.current?.abort()
                  setSelectedMarket(market)
                  setHistoryNotice("")
                  setMarketAvailability([])
                  setAnalysisInput(null)
                  setLoadedHistories({})
                  setDrawSelection(null)
                  setActiveTab("picks")
                  setPicksSubTab("open")
                  setLoadingState("idle")
                }}
              >
                {market}
              </button>
            ))}
          </div>
        </div>

        {analysisInput && (
          <div className="analysis-draw-picker">
            <label htmlFor="analysis-draw-date">Prediction date</label>
            <select id="analysis-draw-date" className="digit-panel-select" value={target}
              onChange={event => {
                setDrawSelection({ today, target: event.target.value })
                setOpenSuttaInput(null)
                setOpenPanelInput("")
                setCopyingKey(null)
                setActiveTab("picks")
                setPicksSubTab("open")
              }}
            >
              <option value={today}>{drawDateLabel.format(indiaNoon(today))} · Today</option>
              <option value={yesterday}>{drawDateLabel.format(indiaNoon(yesterday))} · Yesterday</option>
              {nextDrawDate && <option value={nextDrawDate}>{drawDateLabel.format(indiaNoon(nextDrawDate))} · Next draw</option>}
            </select>
            {replayDate && !loadingSavedPicks && (
              <p role="status">
                {savedPicks ? "Saved pre-Open picks" : "Replayed pre-Open picks"}
                {targetResult ? ` · Actual Open ${targetResult.openPanel} · Close ${targetResult.closePanel}` : " · No complete result in history"}
              </p>
            )}
          </div>
        )}

        <div className="action-row">
          <button
            id="btn-analyze"
            className="analyze-btn"
            onClick={() => fetchAndAnalyze(false)}
            disabled={isBusy}
          >
            {isBusy ? (
              <span className="btn-loading">
                <span className="spinner" />
                Analyzing…
              </span>
            ) : (
              marketPickerExpanded ? `Analyze ${selectedMarket}` : "Analyze again"
            )}
          </button>

          {result && (
            <button
              id="btn-refresh"
              className="refresh-btn"
              onClick={() => fetchAndAnalyze(true)}
              disabled={isBusy}
            >
              Refresh
            </button>
          )}
        </div>

        <details className="analysis-disclosure analysis-settings">
          <summary>Analysis model <span>{analysisVersion === "v2" ? "V2 · Default" : "V1 · Recency"}</span></summary>
          <AnalysisVersionSelector version={analysisVersion} onChange={(version) => { setCopyingKey(null); setAnalysisVersion(version) }} disabled={isBusy} />
        </details>
      </div>

      {isBusy && (
        <p className="analysis-status" role="status">
          {loadingState === "fetching" ? "Loading market history…" : "Preparing predictions…"}
        </p>
      )}

      {historyNotice && (
        <details className="analysis-disclosure analysis-history" open>
          <summary><span>Market history notice</span></summary>
          <p role="status">{historyNotice}</p>
        </details>
      )}
      {marketAvailability.length > 0 && (
        <details className="analysis-disclosure analysis-history">
          <summary>Result availability <span>{marketAvailability.filter(row => row.open === "Confirmed").length} Open · {marketAvailability.filter(row => row.close === "Confirmed").length} Close</span></summary>
          <ul className="analysis-availability">
            {marketAvailability.map(row => (
              <li key={row.market}>
                <strong>{row.market}</strong> <time dateTime={row.date}>{row.date}</time>
                <span>Open {row.open} · Close {row.close}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* ── Error State ──────────────────────────────────────────────────── */}
      {loadingState === "error" && (
        <div className="glass-panel error-panel" role="alert">
          <p className="error-title">Couldn’t run analysis</p>
          <p className="error-msg">{errorMsg}</p>
          <button className="retry-btn" onClick={() => fetchAndAnalyze(retryRefresh.current)}>
            Try again
          </button>
        </div>
      )}

      {/* ── Results ──────────────────────────────────────────────────────── */}
      {analysisVersion === "v1" && predictionInput && !baseResult && (
        <p className="analysis-status" role="alert">Not enough data to generate predictions.</p>
      )}
      {analysisVersion === "v2" && analysisInput && loadingState === "done" && !combined && !isBusy && (
        <div className="glass-panel" role="status">
          {combinedState.error ?? (combinedState.analysis?.status === "unavailable" ? combinedState.analysis.reason : "Preparing V2 predictions…")}
        </div>
      )}
      {result && loadingState === "done" && (analysisVersion === "v1" || combined) && (
        <>
          {combined && (
            <section className="glass-panel" aria-labelledby="panel-type-title">
              <h3 className="section-title" id="panel-type-title">SP or DP forecast</h3>
              <p className="digit-panel-summary">
                <time dateTime={target}>{target}</time> · {replayDate
                  ? useSavedForecast ? "Saved before Open" : "Reconstructed before Open"
                  : manualOpen ? "Manual Open input" : publishedOpenPanel ? "Chart Open" : "Before Open"}
              </p>
              {manualOpen && publishedOpenPanel && knownOpenPanel !== publishedOpenPanel && (
                <p className="digit-panel-summary">Manual input overrides chart Open {publishedOpenPanel}.</p>
              )}
              {availability?.open === "Awaiting chart" && (
                <p role="status" className="digit-panel-summary">Open update pending. Chart odds may be stale.</p>
              )}
              {availability?.close === "Awaiting chart" && (
                <p role="status" className="digit-panel-summary">Close update pending. The chart result may change.</p>
              )}
              <div className="confidence-strip kind-forecast-strip" aria-live="polite">
                {(["open", "close"] as const).map(side => {
                  const forecast = panelTypeDisplay(forecastSource?.[side].panelType)
                  return (
                    <div className="kind-forecast-card" key={side}>
                      <div className="kind-forecast-head">
                        <span className="kind-forecast-label">{side === "open" ? "Open" : "Close"}</span>
                        {!forecastPending && forecast && (
                          <span className="kind-forecast-pill">{forecast.badge}</span>
                        )}
                      </div>
                      <p className="kind-forecast-label">
                        {forecastPending ? "Updating forecast…" : forecast?.odds ?? "Forecast unavailable"}
                      </p>
                      {side === "close" && !forecastPending && forecastSource?.prediction.declaredOpenPanel && (
                        <p className="digit-panel-summary">After Open {forecastSource.prediction.declaredOpenPanel}</p>
                      )}
                    </div>
                  )
                })}
              </div>
              {replayDate && publishedOpenPanel && (
                <p className="digit-panel-summary" aria-live="polite">
                  Reconstructed Close after chart Open {publishedOpenPanel} · <strong className="kind-forecast-label">
                    {combinedState.pending ? "Updating…" : replayClose?.odds ?? "Forecast unavailable"}
                  </strong>
                </p>
              )}
              {closeDpMatch && (
                <div className="close-dp-match" role="status">
                  <strong>{replayDate ? "Close DP pattern matched" : "Close DP pattern match"}</strong>
                  <span>Experimental</span>
                  <p>Open {knownOpenPanel} is a DP and the Close DP forecast is at least 33.0%.</p>
                </div>
              )}
              <p className="digit-panel-summary">Open uses prior draws only. Odds exclude triples.</p>
            </section>
          )}

          {(verifiedDpCalls.open || verifiedDpCalls.close) && (
            <div className="confidence-strip kind-forecast-strip glass-panel">
              {verifiedDpCalls.open && (
                <div className="kind-forecast-card">
                  <div className="kind-forecast-head">
                    <span className="kind-forecast-label">Open</span>
                    <span className="kind-forecast-pill">DP</span>
                  </div>
                </div>
              )}
              {verifiedDpCalls.close && (
                <div className="kind-forecast-card">
                  <div className="kind-forecast-head">
                    <span className="kind-forecast-label">Close</span>
                    <span className="kind-forecast-pill">DP</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── HONEY-POT ALERT ──────────────────────────────────────────── */}
          {result.honeyPotAlert && (
            <div className="honeypot-alert glass-panel">
              <div className="honeypot-header">
                <span className="honeypot-icon">🍯</span>
                <div>
                  <h3 className="honeypot-title">Sequence watch</h3>
                  <p className="honeypot-subtitle">
                    {result.recordsSinceLastSequence} draws without a sequence
                    (avg: {result.averageDroughtLength})
                  </p>
                </div>
              </div>
              <p className="honeypot-desc">
                The model gives these sequence panels extra weight.
              </p>
              <div className="honeypot-picks">
                {result.topPicks
                  .filter((p) => p.isHoneyPotPick)
                  .slice(0, 5)
                  .map((p) => (
                    <span key={p.panel} className="honeypot-panel">{p.panel}</span>
                  ))}
              </div>
            </div>
          )}

          {/* ── Sutta Saturation Map ──────────────────────────────────────── */}
          <div className="analysis-signal-safety-stack">
            <div className="glass-panel">
              <h3 className="section-title analysis-sutta-title">Sutta rankings</h3>

              <div className="sutta-signal-switch" role="group" aria-label="Sutta ranking">
                <button
                  type="button"
                  className="sutta-signal-switch-btn"
                  aria-pressed={suttaSignalView === "open"}
                  onClick={() => {
                    haptic()
                    setSuttaSignalView("open")
                  }}
                >
                  Open
                </button>
                <button
                  type="button"
                  className="sutta-signal-switch-btn"
                  aria-pressed={suttaSignalView === "close"}
                  onClick={() => {
                    haptic()
                    setSuttaSignalView("close")
                  }}
                >
                  Close
                </button>
              </div>

              {suttaSignalView === "open"
                ? renderSuttaSignalList("Open Sutta", openSuttaRanking)
                : renderSuttaSignalList(
                    hasKnownOpen ? "Adjusted Close Sutta" : "Close Sutta",
                    closeSuttaRanking,
                  )}

              <button
                type="button"
                className="sutta-map-tools-toggle"
                onClick={() => {
                  haptic()
                  setSuttaCopyExpanded((value) => !value)
                }}
                aria-expanded={suttaCopyExpanded}
              >
                <span>Copy Sutta / Jodi</span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  style={{ transform: suttaCopyExpanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}
                >
                  <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>

              {suttaCopyExpanded && (
                <div className="sutta-map-tools" inert={analysisVersion === "v2" && updatingCombined ? true : undefined}>
                  <BetCopyDesk
                    copyCount={copyCount}
                    onCopyCountChange={setCopyCount}
                    openSuttas={openCopySuttas}
                    closeSuttas={closeCopySuttas}
                    jodis={generatedJodis}
                    copyingKey={copyingKey}
                    handleCopy={handleCopy}
                  />
                </div>
              )}
            </div>

            <div className={`glass-panel avoid-digit-panel digit-panel ${displayedDigitMode !== "absent" ? "present-digit-panel" : ""}`}>
              <div className="digit-panel-toolbar">
                <h3 className="section-title">{displayedDigitMode === "single" ? "1-digit picks" : "2-digit picks"}</h3>

                <select
                  className="digit-panel-select"
                  aria-label="Choose digit prediction"
                  value={displayedDigitMode}
                  onChange={(event) => {
                    haptic()
                    const mode = event.target.value
                    setDigitPanelMode(mode === "absent" || mode === "single" ? mode : "present")
                  }}
                >
                  <option value="present">May appear</option>
                  <option value="absent">May be absent</option>
                  {analysisVersion === "v2" && <option value="single">One digit may appear</option>}
                </select>
              </div>

              <div className="avoid-digit-grid">
                {analysisVersion === "v2" && combined ? (
                  <>{(["open", "close"] as const).map((side) => <div className="avoid-digit-column" key={side}>
                    <div className="avoid-digit-column-head"><span className="avoid-digit-label">{side === "open" ? "Open" : "Close"}</span></div>
                    <div className="avoid-digit-row">{(displayedDigitMode === "single"
                      ? digitPicks ? [digitPicks[side]] : []
                      : displayedDigitMode === "present" ? combined[side].presentDigits : combined[side].absentDigits).map((digit) => <div key={digit} className="avoid-digit-chip"><span className="avoid-digit-number">{digit}</span></div>)}</div>
                    {displayedDigitMode === "single" && !digitPicks && <p className="avoid-digit-status" role="status">{combinedState.digitError ?? "Calculating one-digit pick…"}</p>}
                    {displayedDigitMode === "single" && savedV2 && !savedV2.digits && digitPicks && <p className="avoid-digit-status">Replayed</p>}
                  </div>)}</>
                ) : displayedDigitMode === "present" ? (
                  <>
                    <PresentDigitColumn label="Open" prediction={presentDigitsPrediction?.open ?? null} />
                    <PresentDigitColumn label="Close" prediction={presentDigitsPrediction?.close ?? null} />
                  </>
                ) : (
                  <>
                    <AvoidDigitColumn label="Open" prediction={absentDigitsPrediction?.open ?? null} />
                    <AvoidDigitColumn label="Close" prediction={absentDigitsPrediction?.close ?? null} />
                  </>
                )}
              </div>
            </div>
          </div>

          {!replayDate && <details className="glass-panel analysis-disclosure analysis-open-result">
            <summary>Enter Open result{knownOpenSutta !== null && <span> Sutta {knownOpenSutta}</span>}</summary>

            <div style={{ marginBottom: "12px" }}>
              <label htmlFor="analysis-open-panel" className="text-sm" style={{ color: "rgba(255,255,255,0.6)", display: "block", marginBottom: "6px" }}>
                Open panel (3 digits)
              </label>
              <input
                id="analysis-open-panel"
                type="tel"
                className="glass-input"
                placeholder="e.g. 368"
                maxLength={3}
                value={openPanelInput}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, "").slice(0, 3)
                  setOpenPanelInput(val)
                  if (val.length === 3) {
                    const sutta = calculateSutta(val)
                    setOpenSuttaInput(sutta)
                    setPicksSubTab("jodi")
                  } else {
                    setOpenSuttaInput(null)
                  }
                }}
              />
            </div>

            <p id="analysis-open-sutta-label" className="text-sm" style={{ color: "rgba(255,255,255,0.6)", display: "block", marginBottom: "6px" }}>
              Or select Open Sutta
            </p>
            <div className="sutta-grid" role="group" aria-labelledby="analysis-open-sutta-label">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => (
                <button
                  key={s}
                  aria-pressed={openSuttaInput === s}
                  className={`sutta-cell ${openSuttaInput === s ? "sutta-saturated" : ""}`}
                  style={{
                    borderColor: openSuttaInput === s ? "#f59e0b" : "rgba(255,255,255,0.15)",
                    cursor: "pointer",
                    background: openSuttaInput === s ? "rgba(245,158,11,0.2)" : "transparent",
                  }}
                  onClick={() => {
                    if (openSuttaInput === s) {
                      setOpenSuttaInput(null)
                      setOpenPanelInput("")
                    } else {
                      setOpenSuttaInput(s)
                      setOpenPanelInput("")
                      setPicksSubTab("jodi")
                    }
                  }}
                >
                  <span className="sutta-number">{s}</span>
                </button>
              ))}
            </div>

            {openSuttaInput !== null && (
              <p style={{ color: "#f59e0b", fontSize: "13px", marginTop: "10px", textAlign: "center" }}>
                Close and Jodi predictions updated
              </p>
            )}
          </details>}

          <details className="analysis-disclosure analysis-method">
            <summary>Model details</summary>
            {/* ── Status Bar ───────────────────────────────────────────────── */}
            <div className="status-bar glass-panel">
              <div className="status-item">
                <span className="status-label">2yr Draws</span>
                <span className="status-value">{result.totalDraws.toLocaleString()}</span>
              </div>
              <div className="status-divider" />
              <div className="status-item">
                <span className="status-label">Volume</span>
                <span className="status-value volume-high">{usesSharedDefaults ? "Unrated" : result.volumeTier}</span>
              </div>
              <div className="status-divider" />
              <div className="status-item">
                <span className="status-label">Mode</span>
                <span className={`status-value ${getTemporalBadgeColor(result.temporalMode)}`}>
                  {result.temporalMode}
                </span>
              </div>
              <div className="status-divider" />
              <div className="status-item">
                <span className="status-label">Seq Rate</span>
                <span className="status-value">{result.stats.sequenceRate.toFixed(2)}%</span>
              </div>
            </div>

            {analysisVersion === "v1" && <div className="confidence-strip glass-panel">
              <ConfidenceBadge label="Open" panelHits={backtestReport?.open.panelTop10} panelDraws={backtestReport?.open.n} liveSuttaAcc={suttaAccuracyReport?.open.accuracy} liveSuttaLabel={`7d Top ${copyCount}`} />
              <ConfidenceBadge label="Close" panelHits={backtestReport?.close.panelTop10} panelDraws={backtestReport?.close.n} panelLabel="Close after Open Top 10" liveSuttaAcc={displayedCloseAccuracy?.accuracy} liveSuttaLabel={`7d Top ${copyCount}`} />
              <ConfidenceBadge label="Jodi" panelHits={backtestReport?.jodi.panelTop10} panelDraws={backtestReport?.jodi.n} panelLabel="Close after Open Top 10" liveSuttaAcc={displayedJodiAccuracy?.accuracy} liveSuttaLabel={`7d Top ${copyCount}`} />
            </div>}
            {analysisVersion === "v2" && combined && <p className="analysis-version-description" role="status">
              Target date {combined.targetDate}{updatingCombined ? " · Updating V2…" : !combinedState.accuracy && !combinedState.error ? " · Backtesting V2…" : ""}
              {combinedState.error ? ` · ${combinedState.error}` : ""}
            </p>}

            {suttaAccuracyReport && (
              <div className="confidence-strip glass-panel" style={{ marginTop: "12px" }}>
                <div className="status-item">
                  <span className="status-label">Open accuracy · Top {copyCount}</span>
                  <span className="status-value">{suttaAccuracyReport.open.label}</span>
                </div>
                <div className="status-divider" />
                <div className="status-item">
                  <span className="status-label">{hasKnownOpen ? "Adjusted Close" : "Close"} accuracy · Top {copyCount}</span>
                  <span className="status-value">{displayedCloseAccuracy?.label}</span>
                </div>
                <div className="status-divider" />
                <div className="status-item">
                  <span className="status-label">Jodi accuracy · Top {copyCount}</span>
                  <span className="status-value">{displayedJodiAccuracy?.label}</span>
                </div>
                <div className="status-divider" />
                <div className="status-item">
                  <span className="status-label">Backtest window</span>
                  <span className="status-value">
                    {suttaAccuracyReport.startDate}–{suttaAccuracyReport.endDate} · {suttaAccuracyReport.drawsTested} draws
                  </span>
                </div>
                <div className="status-divider" />
                <div className="status-item">
                  <span className="status-label">Sutta model</span>
                  <span className="status-value">{suttaModelLabel}</span>
                </div>
              </div>
            )}

          {/* ── Intelligence Cards ───────────────────────────────────────── */}
          <div className="intel-grid">
            <div className="intel-compact-panel">

              <details className="intel-detail">
                <summary className="intel-summary-row">
                  <span className="intel-summary-title">
                    <span className="intel-icon">📅</span>
                    Time of month
                  </span>
                  <span className={`intel-badge intel-badge--compact ${getTemporalBadgeColor(result.temporalMode)}`}>
                    {result.temporalMode}
                  </span>
                </summary>
                <p className="intel-desc intel-detail-copy">
                  {result.temporalMode === "Payday" &&
                    "The model reduces its penalty for popular panels to 0.7×."}
                  {result.temporalMode === "Month-End" &&
                    "The model increases its penalty for popular panels to 1.3×."}
                  {result.temporalMode === "Normal" &&
                    "The model uses its standard penalty for popular panels."}
                </p>
              </details>

              <details className="intel-detail">
                <summary className="intel-summary-row">
                  <span className="intel-summary-title">
                    <span className="intel-icon">💧</span>
                    Source market
                  </span>
                  <span className={`intel-badge intel-badge--compact ${result.liquiditySourceHadPopular ? "intel-danger" : "intel-safe"}`}>
                    {result.liquiditySourceMarket
                      ? result.liquiditySourceHadPopular ? "Popular source" : "Hard source"
                      : "No source"}
                  </span>
                </summary>
                {result.liquiditySourceMarket ? (
                  <>
                    <div className="liquidity-flow liquidity-flow--compact">
                      <span className="liquidity-source">{result.liquiditySourceMarket}</span>
                      <span className="liquidity-arrow">→</span>
                      <span className="liquidity-target">{result.market}</span>
                    </div>
                    <p className="intel-desc intel-detail-copy">
                      {result.liquiditySourceHadPopular
                        ? `The source market drew a sequence. Model multiplier 1.5×.`
                        : `The source market drew a non-sequence result. Model multiplier 0.9×.`}
                    </p>
                  </>
                ) : (
                  <p className="intel-desc intel-detail-copy intel-muted">No source market tracked for {result.market}.</p>
                )}
              </details>

              <details className="intel-detail">
                <summary className="intel-summary-row">
                  <span className="intel-summary-title">
                    <span className="intel-icon">🌵</span>
                    Sequence
                  </span>
                  <span className="drought-summary-text">{result.recordsSinceLastSequence} draws</span>
                </summary>
                <div className="drought-stats drought-stats--compact">
                  <span className="drought-current">{result.recordsSinceLastSequence} draws</span>
                  <span className="drought-avg">avg: {result.averageDroughtLength}</span>
                </div>
                <p className="intel-desc intel-detail-copy">
                  {result.honeyPotAlert
                    ? "The model gives sequence panels extra weight."
                    : result.recordsSinceLastSequence > result.averageDroughtLength
                    ? "More draws than usual since the last sequence."
                    : "Within the usual range."}
                </p>
              </details>
            </div>
          </div>
            {analysisVersion === "v1" && v1Metrics.error && (
              <p className="analysis-version-description">{v1Metrics.error}</p>
            )}
          </details>

          {/* ── Tab Navigation ───────────────────────────────────────────── */}
          <AnalysisTabs
            digitPairs={analysisVersion === "v2" ? combinedState.accuracy?.digitPairs : undefined}
            panelAccuracy={analysisVersion === "v2" ? combinedState.accuracy?.panelShortlist40 : undefined}
            specialistAccuracy={analysisVersion === "v2" ? combinedState.accuracy?.specialistAccuracy : undefined}
            analysisVersion={analysisVersion}
            updatingCombined={analysisVersion === "v2" && updatingCombined}
            result={result}
            jodiResult={jodiResult}
            jodiPrediction={jodiPrediction}
            backtestReport={backtestReport}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            picksSubTab={picksSubTab}
            setPicksSubTab={setPicksSubTab}
            selectedMarket={selectedMarket}
            copyingKey={copyingKey}
            handleCopy={handleCopy}
            getScoreColor={getScoreColor}
            pct={pct}
            dpPrecision={dpPrecision}
          />
        </>
      )}

    </>
  )
}

// ─── Format picks as copyable text ──────────────────────────────────────────────
