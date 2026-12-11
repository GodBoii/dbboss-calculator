# V2 double-panel occurrence study

The target is whether the panel is a double panel (DP) or a single panel (SP). Triple panels are excluded from the binary scores. The three replays cover Open, Close before Open, and Close with the target market's full Open panel declared. These scores measure DP occurrence. The separate 20-panel list ranks exact DP candidates.

## Results

Across 5,744 market-days, the replay evaluated 132 fitted phase/model combinations. No candidate cleared the promotion criteria. Production V2 favored SP on every audit forecast. The two selection winners also made zero DP forecasts at the app's 50% cutoff.

PWA 1.0.58 includes the two selected probability adjustments at the user's request. The evidence below reflects the original comparison against V2 before those adjustments. The cutoff for favoring DP remains 50%.

| August-December 1 audit | True DPs / SP-or-DP draws | V2 Brier | Candidate Brier | V2 DP average precision | Candidate DP average precision | DP hits in five daily picks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Open, historical digit and panel frequency | 345 / 1,291 | 0.195250 | 0.195231 | 27.35% | 27.45% | 133 to 135 / 480 |
| Close before Open | 310 / 1,290 | 0.180926 | — | 27.82% | — | 119 / 480 for V2 |
| Close after Open, declared Open kind | 310 / 1,290 | 0.180055 | 0.179522 | 30.45% | 30.04% | 133 to 126 / 480 |

The Open candidate's Brier improvement versus V2 was 0.000019, with a 95% week-block interval of −0.000096 to +0.000148. The after-Open Close candidate improved Brier by 0.000533, with an interval of −0.000339 to +0.001351. Both intervals include zero, and both gains were uncertain against the intercept-only control as well. No before-Open Close candidate passed selection.

The after-Open Close candidate's exploratory 30% cutoff hit 11 of 20 in the audit, covering 11 of 310 realized DPs (3.55% recall). It made a single successful call in the extension. A 30% cutoff would change the meaning of the SP/DP label, and this retrospective threshold check provides too few calls to support that change.

Rolling DP rates and prior DP gaps gave 134 of 480 top-five hits for Close before Open versus V2's 119, but the same model lost on selection Brier and on extension Brier. The strongest-regularized exact prior-month and same-weekday lag models both worsened audit Brier in every phase. Prior cross-market activity and DP counts also worsened audit Brier across all three phases at that regularization level. The [score file](results.json) includes the full selection, audit and extension comparisons, with every model's call counts.

## Data and method

The replay uses the [December 10 chart snapshot](../../backtest_reports/2026-12-10-digit-extension-charts.json.gz), which has complete market-days through December 9. It covers the 12 V2 pool markets and Supreme Day, matching the established 13-market V2 replay. There were no outcome conflicts on the 9,258 market-days shared with the [December 2 snapshot](../../backtest_reports/2026-12-02/market-sync-source.json.gz). The older source has 46 additional rows from July 29 through August 5, 2024, before the study period. Both V2 and the candidates use the same December 10 source.

The replay calls the shipping TypeScript predictor for each eligible market-day. The regularized logistic candidates learn an adjustment to V2's log odds. The intercept-only control can correct base-rate drift while preserving the V2 order. The fixed 25% control gives a simple probability benchmark.

| Period | Dates | Use |
| --- | --- | --- |
| Fit | July 2025-April 2026 | Estimate coefficients and feature categories |
| Selection | May-July 2026 | Select up to one candidate per phase |
| Audit | August-December 1, 2026 | Compare against the released V2 and intercept-only controls |
| Extension | December 2-9, 2026 | Check later behavior |

The study tests calendar position, market and weekday, yesterday's draw, sequences of the last few draws, the last matching weekday, exact week and month lags, rolling DP rates and gaps, other markets' previous activity and DP counts, and a declared Open's kind, panel, digits and Sutta. Lagged draw features include exact Open and Close panels, Jodi, digit membership, repeated digit, sum, spread and parity. Historical result frequencies measure how often numbers appeared in the chart. Peer DP counts are accompanied by the number of observed peer market-days to account for changing schedules. An exact calendar lag with no matching chart row is marked missing.

Every chart feature uses data strictly before the forecast date, except the same market's declared Open in the after-Open forecast. Other markets' same-day results are omitted because the archive has no publication timestamps. The date partitions were applied retrospectively, and earlier repository research inspected overlapping dates. The extension covers eight days.

The selection rule requires lower Brier loss and higher DP average precision than both the released V2 and the intercept-only adjustment. Of the qualifying candidates, the one with the lowest selection Brier loss advances. Promotion requires the selected model to beat both controls on audit Brier loss with a positive lower bound in the 95% week-block bootstrap, improve DP average precision, at least tie the audit daily top-five DP hit count, and avoid increasing extension log loss.

Brier loss is average squared probability error. DP average precision summarizes the precision-recall curve as the DP threshold varies. The daily top-five comparison assigns five calls per phase on dates with at least five eligible forecasts. It is a retrospective ranking comparison, including for Close forecasts that become available at different times. The app favors DP only above 50% estimated DP probability.

## Operator hypothesis

The proposed mechanism depends on how the operator weighs profit against the number or amount of winning bets. The archive records published results and includes no wager amounts by outcome, effective payout exposure, or evidence of which results an operator considered. The [public forum](https://dpboss.direct/matka-guessing-forum?page=2) accepts guesses before results. The [project's forum archive](../dp_forum_signal_v1/forward_snapshots.jsonl) contains two pre-result snapshots, both from September 25, 2026. Those counts measure public posts. The study tests chart-derived frequencies and transitions and makes no operator-liability inference.

## Reproduce

From the repository root, with the project's Node dependencies and Python with NumPy, SciPy and scikit-learn installed:

```powershell
$source = 'backtest_reports/2026-12-10-digit-extension-charts.json.gz'
$ledger = Join-Path $env:TEMP 'dp-v2-patterns-replay.jsonl'
node research/dp_v2_patterns/replay.cjs $source 2025-07-01 2026-12-09 |
  Set-Content -Encoding utf8 $ledger
python research/dp_v2_patterns/study.py $source $ledger --output research/dp_v2_patterns/results.json
```

Replay rows include `baseline` for the original V2 fit and `production` for the app's current forecast. The study emits `selected_weights` for each phase so the deployed coefficients can be checked against the training replay.
