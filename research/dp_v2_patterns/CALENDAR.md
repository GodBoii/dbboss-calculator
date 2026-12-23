# V2 DP occurrence calibration in 1.0.84

The SP or DP card estimates DP probability among SP and DP outcomes. Triples are excluded. Panel selection, exact-number rankings and the 50% decision threshold are unchanged.

Open and pre-Open Close now average the earlier V2 probability and a logistic estimate with a Monday-to-Sunday slope, Sunday indicator and regularized market offsets. The calendar component uses only complete draws before January 2026 and only runs for fitted markets from January 2026 onward. A full declared Open keeps the previous Close model. The attempted after-Open blend increased January–June Brier error from 0.176477 to 0.176770 and reduced full-period average precision from 29.28% to 29.18%.

## Retrospective results

On 4,091 complete market-days across 14 markets from January 1 to December 9, 2026, all 12,273 stage probabilities matched the independent calculation within 1e-10 and raw DP masses were unchanged. Both Close stages share outcomes. Lower Brier and log loss are better. Average precision (AP) measures how well higher probabilities identify DPs.

| Stage | Eligible | Brier before → after | Log loss before → after | AP before → after |
| --- | ---: | ---: | ---: | ---: |
| Open | 4,083 | 0.197527 → 0.197176 | 0.583816 → 0.582970 | 29.76% → 31.14% |
| Close before Open | 4,081 | 0.179689 → 0.179189 | 0.544075 → 0.542689 | 26.01% → 27.56% |
| Close after Open | 4,081 | 0.178465 unchanged | 0.540641 unchanged | 29.28% unchanged |

Both adjusted stages improved Brier in January–June and July–December. The 95% paired week bootstrap intervals for Brier reduction were [0.000050, 0.000639] and [0.000158, 0.000856] respectively. These descriptive intervals omit model selection uncertainty. We inspected 2026 results when comparing calendar-only and market-adjusted estimates, full replacement and equal blends. Existing V2 weights also used overlapping history. This is retrospective evidence. Every forecast still favored SP.

In a separate check on 100 later market-days (December 10–17), Open Brier fell from 0.172340 to 0.171511 and pre-Open Close rose from 0.159497 to 0.160212. After-Open Close stayed at 0.160211. This small sample gives mixed evidence about future performance.

## Reproduction

Use the repository root and the December 10 snapshot. Run the replay at 7413514 for the original ledger and at the release for the updated ledger, changing the output filename. The replay checks Open invariance after the target Open is supplied.

```sh
node research/dp_v2_patterns/replay.cjs backtest_reports/2026-12-10-digit-extension-charts.json.gz 2026-01-01 2026-12-09 --all-markets > old.jsonl
python research/dp_v2_patterns/fit_calendar.py --old old.jsonl --new new.jsonl
```

Use --write-fit to regenerate the calendar coefficients. For the separate check, append only December 10–17 rows from backtest_reports/2026-12-18-sutta-input.json to the corresponding charts in the snapshot after verifying matching overlapping panels. Replay those dates at both revisions and average squared DP probability errors by stage.
