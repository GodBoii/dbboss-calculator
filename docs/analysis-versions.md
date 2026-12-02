# Analysis V1 and V2

The Analysis section defaults to V2. V1 remains selectable and is labeled **Less accurate** in the model selector. Switching versions keeps the selected market, session, declared Open input, copy count, and active view. Loading another market retains the chosen version. Leaving and reopening the Analysis component resets it to V2.

V1 uses the dedicated panel and DP rankers, with separate Open and Close SP-30 lists. The full-score APIs added for V2 are opt-in. V1 does not receive the added full-order/probability fields.

V2 uses a weighted combination. It ports the fixed `all10`, `sp30` and `dp20` selections and market overrides from `research/combined_prediction_v1/selection.json` into `src/lib/combined-policy.ts`. It does not run research searches or fit coefficients in the browser. These rules did not establish a consistent accuracy improvement on the later October audit.

## Outputs

- Top 10 Open and Close panels use the endpoint's combined ranking in V2, with the weekday pre-Open Close route below.
- Expandable SP sections contain exactly 30 panels with three distinct digits.
- DP lists contain exactly 20 panels with two distinct digits.
- The V2 Open, Close and Jodi Close tabs can copy 60 unique panels. The copy includes every panel in the Top 10, SP-30 and DP-20 and fills overlaps with the next ranked panel of the same type.
- V2 also offers a model-ranked Close 60 on Monday through Thursday. The separate copy uses a fitted Close ranking at the same 60-panel budget. When all picks are SP, the copy label says **Copy fitted Close 60 SP**. Entering a full Open panel switches to a blend that includes the known-Open V2 ranking. [Fitted Close study](../research/v2_weekday_1000/JOINT_REPORT.md)
- V2 normally derives Sutta rankings and present/absent pairs from the combined panel distribution. After a full Open panel on Monday through Thursday, the Close Sutta ranking blends the combined order with the production Close Sutta order.
- V2 applies the fitted Open DP ranking Monday through Thursday on supported markets with sufficient chart history. It reorders the 20 Open DP picks and feeds those picks into the existing 60-panel copy list. On the October–November replay, the original deduplicated list rose from 102 to 108 hits out of 368 at the same per-draw pick counts. [Open DP replay](../research/v2_weekday_1000/PANEL_BRANCH_REPORT.md)
- The existing count control still selects 1-10 Open and Close Suttas, and Jodi remains their count-squared Cartesian grid.
- Declared Open panels activate the known-Open Close model. A Sutta-only input uses smoothed historical Open-to-Close conditioning with a minimum weight of 0.25; exact-panel features remain unavailable in that case.
- The verified DP-call boundary remains unchanged. V2 does not emit a verified DP alert.

V2 uses only complete legal rows strictly before its target date, within the existing 28-calendar-month history. It derives Suttas/Jodi from panel digits, rejects conflicting dates, and requires 180 completed draws. Live Analysis estimates the next operating date from verified weekday history after a completed or normally closed date. An unfinished Main Bazar result keeps its original draw date during the overnight window. A declared Open conditions Close on its active draw date.

## Monday–Thursday panel rankings

Both versions use cross-market panel frequency for Close Top-10 before Open on Monday through Thursday in India time, when sufficient pooled history is available. V1's Open and Close SP-30 lists blend their baseline order with historical frequency on those days. Friday through Sunday use the baseline rankings and remain available. The [weekday audit](../backtest_reports/2026-11-29/weekday-panel-audit.md) reports paired hit counts, the model history and the replay procedure.

With a full Open panel on those days, V1 Jodi Close blends 75% of its dedicated Close panel rank with 25% of the V2 Close panel rank. V2 Close Sutta blends 25% of the combined rank with 75% of the native production Sutta rank. Manual Open entry uses the original India target date and keeps the target day's Close out of the history. The [Jodi Close audit](../backtest_reports/2026-11-29/jodi-close-audit.md) reports both before-Open and after-Open accuracy.

## Responsiveness and metrics

Each Analyze click reads the public result board directly from the browser. A dated report can trigger an early chart refresh. Only the existing dated chart is allowed to change a model input. The availability list shows each market's Open and Close state. Successful charts are saved when another market fails, and IndexedDB records the first chart observation of recent Open and Close phases separately. The freshness schedule follows provider listings while fitted feature timings stay fixed.

The [November 25–December 1 regression](../backtest_reports/2026-12-02/market-sync-seven-day.md) replays current and previous V2 forecasts against the standalone Python model on identical outcomes. The chart archive lacks intraday publication timestamps, so other markets' same-day results remain outside default V2 features.

V2 runs in a dedicated worker. It sends live predictions before calculating the 30-day panel backtest and 7-day Sutta/Jodi report. V1's panel backtest applies its Jodi Close blend in the Jodi bucket. V2 uses its own callbacks. Historical replays disclose today's Open only for the after-Open Close forecast.

Changing market/version cancels the old worker. Editing Open inputs preserves the input element and shows an updating state; prediction copy controls are disabled while their result is stale. Changes to the count preserve the live ranking and hide accuracy computed for another count until its replacement is ready. Responses from cancelled workers are ignored.

V1 calibration figures are hidden in V2. V2 derived digit pairs do not inherit V1's reliability or safe-call labels. Insufficient history and worker errors are shown explicitly rather than silently displaying V1 predictions as V2.

## Verification

Run:

```powershell
node scripts/verify-analysis-versions.cjs
npx tsc --noEmit
npm run lint
npm run build
```

The verification script uses tracked fixtures and the tracked frozen chart CSV. It needs no downloaded replay cache, network request, or historical Git object. It checks 21 complete V1 baseline snapshots, three original backtests, 189 baseline combined lists against the frozen research reference, weekday routing, V1 SP-30 and known-Open DP handling, copy counts, input immutability, future exclusion, insufficient history, and Sutta zero.

Manual browser checks cover V1/V2 switching, the declared panel and Sutta-zero inputs, cancelled requests, SP expansion and copying, count changes, V2 Stats, and responsive layout. App/PWA version 1.0.26 is synchronized across package metadata, lockfile, manifest, service worker, and the in-app version.

## V2 one-digit picks

Select **One digit may appear** in the V2 digit selector. The Open forecast
uses the 60-day adaptive rule from the pre-Open digit study on Monday–Thursday.
The baseline covers other dates and insufficient history. The experts were
frozen as of October 2026. The bundled replay seeds the rolling history through
November 26, and the digit worker replays more recent dates from available charts
when the view is selected.

Close uses the original before-Open V2 appearance probabilities, including
when an Open result has been entered. The adaptive Open replay gained 11 hits
across 2,363 panels. Its paired 95% weekly interval was −0.59 to +1.53
percentage points.

Run `node scripts/verify-one-digit-open.cjs` to check the runtime against
the research replay.

To regenerate the fitted artifact, run the timing and edge replays from the timing study, then pass their output directory to the Open digit fit exporter in the same research folder.
