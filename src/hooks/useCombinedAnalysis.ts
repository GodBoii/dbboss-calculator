import { useEffect, useMemo, useRef, useState } from "react"
import type { CombinedAnalysis, AnalysisVersion } from "@/lib/combined-prediction"
import type { CombinedRequest, CombinedResponse } from "@/lib/combined-analysis.worker"
import type { PredictionResult } from "@/lib/predictor"
import type { PanelRecord } from "@/lib/db"
import type { BacktestReport } from "@/lib/backtest"
import type { CombinedSuttaAccuracy } from "@/lib/combined-accuracy"

type Request = Omit<CombinedRequest, "copyCount" | "digitOnly" | "metricsOnly">
interface State {
  request: Request
  analysis: CombinedAnalysis | null
  replayAfterOpen: CombinedAnalysis | null
  backtest: BacktestReport | null
  accuracy: CombinedSuttaAccuracy | null
  metricsCount: number
  error: string | null
}

export function useCombinedAnalysis(version: AnalysisVersion, base: (Pick<PredictionResult, "market" | "analysisDateISO" | "analysisAsOfISO"> & { useMarketCalendar?: boolean }) | null, records: PanelRecord[],
  allMarkets: Record<string, PanelRecord[]>, knownOpenSutta: number | null, knownOpenPanel: string | null, copyCount: number, showOneDigit = false,
  replayOpenPanel: string | null = null) {
  const request = useMemo<Request | null>(() => version === "v2" && base ? {
    market: base.market, records, allMarkets, analysisDateISO: base.analysisAsOfISO ?? base.analysisDateISO,
    useMarketCalendar: base.useMarketCalendar, knownOpenSutta, knownOpenPanel, replayOpenPanel,
  } : null, [version, base, records, allMarkets, knownOpenSutta, knownOpenPanel, replayOpenPanel])
  const [state, setState] = useState<State | null>(null)
  const lastLive = useRef<{
    request: Request
    mode: "panel" | "sutta"
    reports: Map<number, Extract<CombinedResponse, { kind: "metrics" }>>
  } | null>(null)
  useEffect(() => {
    if (!request) {
      lastLive.current = null
      return
    }
    let active = true
    const previousLive = lastLive.current?.request === request ? lastLive.current : null
    const report = previousLive?.reports.get(copyCount)
    if (report) {
      queueMicrotask(() => {
        if (active) setState(previous => previous?.request === request
          ? { ...previous, accuracy: report.accuracy, backtest: report.backtest, metricsCount: copyCount, error: null } : previous)
      })
      return () => { active = false }
    }
    let worker: Worker
    const initial = (): State => ({ request, analysis: null, replayAfterOpen: null, backtest: null, accuracy: null, metricsCount: copyCount, error: null })
    const fail = (message: string) => {
      if (active) setState(previous => ({ ...(previous?.request === request ? previous : initial()), error: message }))
    }
    try { worker = new Worker(new URL("../lib/combined-analysis.worker.ts", import.meta.url)) }
    catch {
      queueMicrotask(() => fail("V2 could not start on this browser. Select V1 or analyze again."))
      return () => { active = false }
    }
    worker.onmessage = (event: MessageEvent<CombinedResponse>) => {
      if (!active) return
      const response = event.data
      if (response.kind === "live" && response.analysis.status === "ready") {
        const live = response.analysis
        lastLive.current = { request, mode: live.knownOpenSutta !== null && live.prediction.declaredOpenPanel === null ? "sutta" : "panel", reports: new Map() }
      }
      if (response.kind === "metrics" && lastLive.current?.request === request) {
        lastLive.current.reports.set(copyCount, response)
      }
      if (response.kind !== "live" || response.analysis.status !== "ready") worker.terminate()
      setState((previous) => {
        const current = previous?.request === request ? previous : initial()
        if (response.kind === "live") return { ...current, analysis: response.analysis, replayAfterOpen: response.replayAfterOpen, error: null }
        if (response.kind === "metrics") return { ...current, backtest: response.backtest, accuracy: response.accuracy, metricsCount: copyCount, error: null }
        return response.kind === "error" ? { ...current, error: response.message } : current
      })
    }
    worker.onerror = () => fail("V2 analysis could not finish. Select V1 or analyze again.")
    const metricsOnly = previousLive?.mode
    try { worker.postMessage({ ...request, copyCount, metricsOnly } satisfies CombinedRequest) }
    catch { queueMicrotask(() => fail("V2 inputs could not be sent. Analyze again.")) }
    return () => { active = false; worker.terminate() }
  }, [request, copyCount])
  const [digitResult, setDigitResult] = useState<{ request: Request; picks?: { open: number; close: number }; error?: string } | null>(null)
  const hasDigits = digitResult?.request === request && Boolean(digitResult?.picks)
  useEffect(() => {
    if (!request || !showOneDigit || hasDigits) return
    let active = true
    const fail = (error: string) => { if (active) setDigitResult({ request, error }) }
    let worker: Worker | undefined
    try {
      worker = new Worker(new URL("../lib/combined-analysis.worker.ts", import.meta.url))
      worker.onmessage = (event: MessageEvent<CombinedResponse>) => {
        if (!active) return
        const response = event.data
        worker?.terminate()
        if (response.kind === "digits") setDigitResult({ request, picks: response.picks })
        if (response.kind === "error") fail(response.message)
      }
      worker.onerror = () => fail("One-digit picks could not be calculated.")
      worker.postMessage({ ...request, copyCount: 0, digitOnly: true } satisfies CombinedRequest)
    } catch {
      queueMicrotask(() => fail("One-digit analysis could not start."))
    }
    return () => { active = false; worker?.terminate() }
  }, [request, showOneDigit, hasDigits])
  const digitState = digitResult?.request === request ? digitResult : null
  const compatible = request && state && state.request.market === request.market && state.request.records === request.records
    && state.request.allMarkets === request.allMarkets && state.request.analysisDateISO === request.analysisDateISO
    && state.request.useMarketCalendar === request.useMarketCalendar && state.request.replayOpenPanel === request.replayOpenPanel
  const current = compatible ? state : null
  const pending = request !== null && current?.request !== request
  return { digits: digitState?.picks ?? null, digitError: digitState?.error ?? null, analysis: current?.analysis ?? null, backtest: current?.backtest ?? null,
    replayAfterOpen: current?.replayAfterOpen ?? null,
    accuracy: !pending && current?.metricsCount === copyCount ? current.accuracy : null, error: pending ? null : current?.error ?? null, pending }
}
