# Analysis V1 and V2

## Mega Analysis

Choose **Analysis → Mega Analysis → Analyze all markets**. One history sync checks all 14 markets. The existing chart endpoint supplies due charts. Browser workers run all predictions, scoring and selection. Each market uses the usual 12-market pool plus its own chart. A missing required pool chart blocks the batch. A failed extra chart only blocks its own report.

Each report shows the next expected draw in India and its preceding 28 calendar days. Only completed draws count. For each replay, all charts stop before the draw date. Jodi Close additionally uses that draw's Open panel and appears when an Open is available for the target. A day without a draw contributes no hit or miss. Historical training uses the chart history available on the device, which can be shorter at the start of the window. Replays apply the current rules retrospectively. They do not prove future performance.

Each list selects its own version by paired hit count. Ties use V2. No eligible draws means no selection. Both Come digits must appear in the panel and both Avoid digits must be absent. Independent choices may overlap. Top 10 panels require an exact hit. SP 30 and DP 20 use equal list sizes and only draws of the corresponding type. Type excludes triples. The 25 Jodis come from the winning version's own 5-by-5 grid, so the grid can differ from combining the two displayed Sutta winners.

Top 40, single digits and the Jodi Close SP list have only V2 scores. The single-digit replay excludes same-day peer results and can differ from the live single-market result. Turn off **Include V2 single digits** to skip its nested 60-day calculations. Completed reports are cached locally by build, date, settings and chart inputs. Cancelling keeps completed reports on screen.

**Copy** uses the saved number formatting and preserves rank order. **Copy market report** includes the dates, picks, versions and hit counts. **Copy results** includes completed reports matching the filter, including collapsed lists.

Run `node scripts/verify-mega-analysis.cjs` for scoring and replay checks and `node scripts/verify-supreme-markets.cjs` for history sync checks.

## Single market

The Analysis section defaults to V2. V1 remains selectable and is labeled **Less accurate** in the model selector. Switching versions keeps the selected market, session, declared Open input, copy count, and active view. Loading another market retains the chosen version. Leaving and reopening the Analysis component resets it to V2.

V1 uses the dedicated panel and DP rankers, with separate Open and Close SP-30 lists. The full-score APIs added for V2 are opt-in. V1 does not receive the added full-order/probability fields.

V2 uses a weighted combination. It ports the fixed `all10`, `sp30` and `dp20` selections and market overrides from `research/combined_prediction_v1/selection.json` into `src/lib/combined-policy.ts`. It does not run research searches or fit coefficients in the browser. These rules did not establish a consistent accuracy improvement on the later October audit.

## Outputs

- Top 10 Open and Close panels use the endpoint's combined ranking in V2, with the weekday pre-Open Close route below.
- Expandable SP sections contain exactly 30 panels with three distinct digits.
- DP lists contain exactly 20 panels with two distinct digits.
- The V2 Open, Close and Jodi Close tabs copy 40 unique panels. Open and Close after a declared Open use the corresponding Top 10 and the next 30 SP picks, filling overlaps from the full SP order. Before Open, Close uses the fitted Close model on supported Monday–Thursday draws and the unrestricted V2 ranking elsewhere. [Top 40 audit and test plan](panel-top40-audit.md)
- V2 normally derives Sutta rankings and present/absent pairs from the combined panel distribution. After a full Open panel on Monday through Thursday, the Close Sutta ranking blends the combined order with the production Close Sutta order.
- The separate V2 copies give 10 leading panels, 30 additional SP panels and 20 additional DP panels, for 60 unique panels altogether. The displayed SP and DP sections match what the buttons copy. The seven-day Stats replay reports each specialist list against draws of its own panel type.
- V2 applies the fitted Open DP ranking to the separate 20-pick Open DP list Monday through Thursday on supported markets with sufficient chart history. [Open DP replay](../research/v2_weekday_1000/PANEL_BRANCH_REPORT.md)
- The existing count control still selects 1-10 Open and Close Suttas, and Jodi remains their count-squared Cartesian grid.
- Declared Open panels activate the known-Open Close model. A Sutta-only input uses smoothed historical Open-to-Close conditioning with a minimum weight of 0.25; exact-panel features remain unavailable in that case.
- The V2 SP or DP forecast displays estimated type probabilities for Open and Close. SP has three distinct digits and DP has two. The percentages are conditional on the outcome being one of those two types.
- The verified DP-call boundary remains unchanged. V2 does not emit a verified DP alert.

V2 uses only complete legal rows strictly before its target date, within the existing 28-calendar-month history. It derives Suttas/Jodi from panel digits, rejects conflicting dates, and requires 180 completed draws. Live Analysis estimates the next operating date from verified weekday history after a completed or normally closed date. An unfinished Main Bazar result keeps its original draw date during the overnight window. A declared Open conditions Close on its active draw date.

## Monday–Thursday panel rankings

Both versions use cross-market panel frequency for Close Top-10 before Open on Monday through Thursday in India time, when sufficient pooled history is available. V1's Open and Close SP-30 lists blend their baseline order with historical frequency on those days. Friday through Sunday use the baseline rankings and remain available. The [weekday audit](../backtest_reports/2026-11-29/weekday-panel-audit.md) reports paired hit counts, the model history and the replay procedure.

With a full Open panel on those days, V1 Jodi Close blends 75% of its dedicated Close panel rank with 25% of the V2 Close panel rank. V2 Close Sutta blends 25% of the combined rank with 75% of the native production Sutta rank. Manual Open entry uses the original India target date and keeps the target day's Close out of the history. The [Jodi Close audit](../backtest_reports/2026-11-29/jodi-close-audit.md) reports both before-Open and after-Open accuracy.

## Responsiveness and metrics

Each Analyze click reads the public result board directly from the browser. A dated report can trigger an early chart refresh. Only the existing dated chart is allowed to change a model input. The availability list shows each market's Open and Close state. Successful charts are saved when another market fails, and IndexedDB records the first chart observation of recent Open and Close phases separately. The freshness schedule follows provider listings while fitted feature timings stay fixed.

The [November 25–December 1 regression](../backtest_reports/2026-12-02/market-sync-seven-day.md) replays current and previous V2 forecasts against the standalone Python model on identical outcomes. The chart archive lacks intraday publication timestamps, so other markets' same-day results remain outside default V2 features.

V2 runs in a dedicated worker. It sends live predictions before calculating the 30-day panel backtest and the 7-day Sutta/Jodi report. Stats also shows the seven-day exact hit rate for the copied Top 40 panels at each forecast time. V1's panel backtest applies its Jodi Close blend in the Jodi bucket. V2 uses its own callbacks. Historical replays disclose today's Open only for the after-Open Close forecast.

When the V2 forecast uses a digit-only Open input, the adjusted Close Sutta and Jodi report replays with only the actual Open digit. Full-panel Sutta and Jodi forecasts use the actual Open panel. The Top 40 panel backtest still evaluates its full-panel after-Open route.

Changing market/version cancels the old worker. Editing Open inputs preserves the input element and shows an updating state; prediction copy controls are disabled while their result is stale. Changes to the count preserve the live ranking and hide accuracy computed for another count until its replacement is ready. Responses from cancelled workers are ignored.

V1 calibration figures are hidden in V2. V2 derived digit pairs do not inherit V1's reliability or safe-call labels. Insufficient history and worker errors are shown explicitly rather than silently displaying V1 predictions as V2.

## SP or DP replay

The type model uses smoothed per-panel weekday rates from the preceding 365 days across the 12 core markets. For Open and for Close after a full Open panel, it also uses the DP share of the V2 SP/DP panel distribution. A full Open panel adds the observed relationship between Open and Close types. A digit-only Open uses the pre-Open type model. The model uses completed dates before the draw and can include a declared same-market Open panel for Close.

Starting in PWA 1.0.58, V2 also adjusts the Open probability using the market's historical frequencies for its most recent Open panel, Close Sutta and Jodi. After a full declared Open, the Close adjustment uses Open type, market, weekday, and the market's past Close DP rate after that Open type. The app favors DP above 50%. [Pattern replay and audit](../research/dp_v2_patterns/REPORT.md)

The original calibration coefficients were fitted on chronological replays from October 2025 through April 2026. The table records the original model's May 1–December 1, 2026 replay for the 13 markets in the December 2 chart snapshot. Five Open triples and seven Close triples were outside the binary score. Brier score is mean squared error for the DP probability. Lower scores are better.

| Forecast | SP/DP outcomes | Fixed 25% DP | Raw V2 Brier | Calibrated Brier | Correct favored type |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open | 2,321 | 0.19499 | 0.19466 | 0.19429 | 1,706 (73.5%) |
| Close before Open | 2,319 | 0.18152 | 0.20231 | 0.17973 | 1,767 (76.2%) |
| Close after Open | 2,319 | 0.18152 | 0.18159 | 0.17899 | 1,767 (76.2%) |

SP was favored in every scored case, so those accuracy rates equal the always-SP baseline. This is a retrospective comparison of estimated probabilities.

Run `node scripts/score-v2-panel-type.cjs 2026-05-01 2026-12-01` to replay the shipping model against the tracked snapshot.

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

## V2 Close present pairs

V2 adjusts the Close **May appear** pair using the previous Close panel before Open and the declared panel after full Open. The fixed offsets were fitted on charts before October 1, 2025. Before Open, the pooled present pair remains the pick when the offset leaves the raw probability leader in first place. Sutta-only input keeps its existing pair rule. Earlier saved pre-Open picks retain their recorded values.

The two offset rules each added two Close hits over 180 days on their own matched controls. On the separate 28-panel December 8–9 replay, the pre-Open rule tied and the confirmed-Open rule added one hit. [Historical replay](../backtest_reports/2026-12-08/digit-close-offsets.json) · [Later replay](../backtest_reports/2026-12-08/digit-close-offsets-extension.json)
