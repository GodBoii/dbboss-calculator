# V2 Close study against the fitted 60-panel shortlist

The target is an exact Close panel match within 60 distinct picks on every scored draw. The primary comparison is the live fitted Close shortlist. That shortlist used 60 SPs on every October–November replay draw. The mixed V2 control used 40 SP and 20 DP. The type-matched control isolates ranking changes within SPs. [Type-matched audit](TYPE_MATCHED_REPORT.md)

## October–November results

All figures use the same 368 Monday–Thursday draws across 13 markets.

| Forecast at 60 distinct panels | Before Open | After full Open |
| --- | ---: | ---: |
| V2 mixed 40 SP and 20 DP | 113/368 (30.71%) | 120/368 (32.61%) |
| V2 ranked 60 SP | 136/368 (36.96%) | 137/368 (37.23%) |
| Current fitted 60 SP | 146/368 (39.67%) | 142/368 (38.59%) |
| Selected supervised blend with scheduled cross-market inputs | 149/368 (40.49%) | 142/368 (38.59%) |
| Same selected blend with stricter 60-minute availability | 147/368 (39.95%) | 141/368 (38.32%) |
| Selected model without same-day cross-market inputs | 150/368 (40.76%) | 133/368 (36.14%) |
| Adaptive combination of eight panel rankers | 139/368 (37.77%) | No candidate qualified |
| Selected source-specific cross-market links | 141/368 (38.32%) | No candidate qualified |

The best selected pre-Open challenger that relied entirely on historical data gained six hits in October and lost two in November. Its combined gain was **4 hits**, with a date-bootstrap interval of **−3.78 to +5.98 percentage points**. The selected schedule-based pre-Open challenger gained three hits, with an interval of −2.27 to +4.03 points. The selected after-Open schedule strategy gained one October hit and lost one November hit. No challenger demonstrated a repeatable improvement over the fitted forecast, so production kept its current ranking.

## Independent directions and combinations

1. **Structural and supervised ranking.** Tested panel multiplicity, local and pooled exact frequency, recency, repeated digits, digit-pair distribution, exact recurrence, weekday history and previous-draw transitions. Known-Open models also used pooled Open-to-Close transitions. Pooled conditional logit, histogram-boosted trees, ensembles, and models trained specifically within the 120 SP alternatives contributed 22 scoring recipes. Tested 114 combinations at three blend weights, some preserving the fitted SP mix and some allowing any 60 legal panels.
2. **Cross-market timing.** Added earlier-date cross-market clues and a separate same-day replay. Only source outcomes scheduled at least 30 minutes before the replay cutoff qualified. The pre-Open cutoff was the target's scheduled Open time. The known-Open scenario used the scheduled midpoint between Open and Close, which is a later prediction than immediate Open entry. Stress-tested the same selected recipes with a 60-minute source delay. Historical charts supply dates and do not confirm actual publication times, so these are availability proxies.
3. **Source-specific links.** Tested prior-day and schedule-gated same-day relationships separately for each source market, target market, and source side. Adjusted digit and Sutta co-occurrences for their marginal frequencies, pooled the available links, and screened 27 combinations. The pre-Open finalist lost five held-period hits. The known-Open screen selected no challenger.
4. **Adaptive ensembles.** Tested 81 configurations blending eight forecasts, with different recency windows, weighting strengths, market-specific shrinkage and fitted-model weight. Each target used earlier-date hit history to compute expert weights. The pre-Open finalist lost seven held-period hits. The known-Open screen selected no challenger.

The supervised models fit on 3,955 weekday draws from January 2025 through June 2026. All three studies screened July–August and selected by September. October and November outcomes were never used to select the reported finalists in these scripts, but were available to prior project research and were used to motivate this follow-up. The results are retrospective. Source-only scores from the earlier chart audit never enter training history. [Frozen chart and source notes](../../backtest_reports/2026-11-29/jodi-close-audit.md) · [Sequential forecast evaluation](https://doi.org/10.2307/2981683)

## What 70–75% would require

The 368 evaluation draws contained 273 SP, 94 DP and one triple. At 60 SP, reaching 70% overall would require at least 258 of those 273 SP outcomes, or 94.5% within SP, while selecting half of the 120 legal SP panels per draw. This sample's maximum SP-only coverage was 74.18%, even with perfect exact-SP picks. Exceeding that rate would require covering some DP or triple outcomes too.

Under a separate diagnostic assumption of uniform outcomes within each type, an oracle that always knew the true type in advance would expect 54.39% coverage with 60 slots. This is an assumption-based reference, not a mathematical upper bound on forecasting with informative inputs. Even a hindsight selection of the best supervised variant in this study reached only 154/368 (41.85%) before Open and 159/368 (43.21%) after Open, and those are invalid as prospective performance estimates.

Taking the union of all 114 supervised variant shortlists reached 254/368 (69.02%) in each channel. That diagnostic exceeds the 60-pick budget and cannot be compared directly with a single live call. It shows why combining all of the candidate lists is different from finding a model that puts the winners inside 60 slots.

V2 now labels the fitted copy action **Copy fitted Close 60 SP** when all 60 picks are SP. The separate mixed shortlist retains its DP coverage.

## Reproduce

Use the [baseline replay export](REPORT.md#reproduce) and the [fitted reference shortlist export](JOINT_REPORT.md#reproduce). Each new Python script takes the replay directory, chart gzip, fitted-reference JSON, and an output path. Run `context_replay.py`, `lead_lag.py` and `adaptive_close.py` to reproduce the three sets of results. The supervised replay also requires scikit-learn. The committed JSON files record the per-period selections, baselines and tested variants.
