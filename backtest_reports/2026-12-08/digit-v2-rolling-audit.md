# V2 digit accuracy through December 7

## Current V2 baseline

Every completed draw contributes one Open panel and one Close panel. A full day across 14 markets has 28 panels. The table counts hits once per panel in each mode. Both digits must match the stated condition for a two-digit pick to hit.

| Calendar window | Completed panels | Two digits absent | Two digits present | One digit present |
| --- | ---: | ---: | ---: | ---: |
| Last 7 days | 172 | 85 (49.42%) | 6 (3.49%) | 44 (25.58%) |
| Last 30 days | 608 | 317 (52.14%) | 30 (4.93%) | 174 (28.62%) |
| Last 90 days | 2,050 | 1,046 (51.02%) | 93 (4.54%) | 580 (28.29%) |
| Last 180 days | 4,230 | 2,152 (50.87%) | 231 (5.46%) | 1,217 (28.77%) |

The 180-day rates correspond to **14.24 absent-pair hits, 1.53 present-pair hits, and 8.06 single-digit hits per 28 panels**. All three predictions hit on the same panel 157 times, or 1.04 times per 28. The [daily data](digit-picks-daily.json) has raw counts for all 180 dates. It reuses previous replays only up to December 5, when the completed input histories still match the [extended chart snapshot](digit-charts-through-dec07.json.gz). December 6 and 7 were replayed against the extended snapshot.

| Date | Completed panels | Two absent hits | Two present hits | One present hit | All three hit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dec 1 | 28 | 12 | 1 | 7 | 1 |
| Dec 2 | 28 | 13 | 1 | 6 | 1 |
| Dec 3 | 28 | 15 | 1 | 8 | 1 |
| Dec 4 | 28 | 16 | 2 | 8 | 2 |
| Dec 5 | 22 | 13 | 1 | 6 | 0 |
| Dec 6 | 10 | 4 | 0 | 1 | 0 |
| Dec 7 | 28 | 12 | 0 | 8 | 0 |

## V2 challengers

The pooled present-pair rule takes the most common pair over the preceding 365 calendar days for the same side. It reached 9/172, 41/608, 128/2,050 and 242/4,230 in the four requested windows. Its gains overlap and come from the same archive. The [December 8 forward registry](digit-present-forward.json) freezes the V2 and pooled pairs for 14 Open and 14 Close panels before the first Open. All 28 were pending at the initial score.

The direct models estimate each digit or pair's probability of meeting its own condition. Logistic and boosted-tree fits use only outcomes before each fit date. Inputs include V2 probability, local and pooled frequencies, previous-panel overlap, how long a pick went without hitting, and scheduled earlier markets. The same-day input check changed the target and late peer panels and verified that the model's features did not change. January through April selected one candidate per objective and side. May through August, September through November 26, and later November and December results measured transfer. [Direct model results](digit-context-results.json)

| V2 challenger | 7-day change | 30-day change | 90-day change | 180-day change |
| --- | ---: | ---: | ---: | ---: |
| Two present, pooled frequency | +3 | +11 | +35 | +11 |
| Two present, direct logistic | +5 | +3 | +19 | +9 |
| Two absent, Open boosted model | +1 | +9 | +24 | +30 |
| Two absent, Close boosted model | 0 | +6 | 0 | +30 |
| One present, pooled Open and Close trained model | +3 | +2 | −15 | −22 |

The absence finalists passed the four rolling windows on their own sides, but the Open model lost two hits in the earlier validation block and the Close model lost five hits in the later holdout. The direct present model also lost four validation hits. The learned one-digit finalists each lost hits in at least one requested window. Those regressions rule out a live model switch based on this study.

## Close after Open

The full-Open replay scored 5,129 matched Close outcomes. For the two pair modes, it used the current V2 adjusted picks as the control. The one-digit control stayed on V2's before-Open path, which matches what the app displays. The test compared blends of before- and after-Open probabilities and estimated how historical Close frequencies change with the declared Open panel. Every selected override lost hits in at least one requested window. [Confirmed Open results](digit-known-open-results.json)

## Reproduce

Run from the repository root. The direct models use NumPy and scikit-learn. The archived run used NumPy 2.4.5 and scikit-learn 1.8.0.

```powershell
$digitSnapshot = 'backtest_reports/2026-12-08/digit-charts-through-dec07.json.gz'
$digitLedger = Join-Path $env:TEMP 'digit-before-open.jsonl'
$digitKnown = Join-Path $env:TEMP 'digit-close-after-open.jsonl'
$digitSchedule = Join-Path $env:TEMP 'digit-market-schedule.json'
node scripts/replay-digit-picks.cjs $digitSnapshot 2025-10-01 2026-12-07 --v2-only > $digitLedger
node scripts/summarize-digit-windows.cjs $digitSnapshot 2026-12-07 $digitLedger
node -r ./research/dp_panel_v3/ts-loader.cjs -e "console.log(JSON.stringify(require('./src/lib/market-schedule.ts').MARKET_TIMINGS))" > $digitSchedule
python research/digit_context_v1/study.py --schedule $digitSchedule --output digit-context.json $digitLedger
node scripts/replay-digit-picks.cjs $digitSnapshot 2025-10-01 2026-12-07 --close-after-open > $digitKnown
python research/digit_context_v1/known_open.py --before $digitLedger --output digit-known-open.json $digitKnown
node scripts/forward-digit-picks.cjs score backtest_reports/2026-12-08/digit-present-forward.json
```
