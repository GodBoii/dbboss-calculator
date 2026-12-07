# Digit picks backtest and challenger results

The default V2 model hit 51.13% for two absent digits, 5.62% for two present digits, and 28.35% for one present digit. The backtest scored 5,113 completed draws across 14 markets from October 1, 2025 through December 6, 2026. Each draw contributed an Open and a Close panel, and each mode produced one forecast per panel. V2 remains the live model because the challengers did not pass the later accuracy checks.

## Current baseline

| Prediction | Open hits / 5,113 | Close hits / 5,113 | Overall hits / 10,226 | Random-pick rate |
| --- | ---: | ---: | ---: | ---: |
| Both digits absent | 2,652 (51.87%) | 2,577 (50.40%) | 5,229 (51.13%) | 50.67% |
| Both digits present | 272 (5.32%) | 303 (5.93%) | 575 (5.62%) | 5.53% |
| One digit present | 1,412 (27.62%) | 1,487 (29.08%) | 2,899 (28.35%) | 27.43% |

A two-digit pick counts as a hit only when both digits meet the rule in the same panel. The random-pick reference averages the exact coverage of uniform digit or distinct-pair choices over the panel sizes observed in the replay. The standalone models shown in the V1 view returned 5,235 absent candidate hits (51.19%) and 588 present-pair hits (5.75%). The standalone absence model assigned none of these candidates `CALL` status.

## Challenger results

The screen tested 24 frequency settings and four adjustments to the spread of V2's panel probabilities for each mode. The two pair modes also tested the corresponding standalone V1 model. Frequency candidates used the market's recent results, the same weekday, the previous panel's kind, or a pool of all markets. History-based scores used earlier results only. Each challenger submitted the same number of digits as V2. Where the underlying top pick was unchanged, the challenger preserved V2's adaptive or specialist pick.

The screen selected one candidate per mode on October 2025 through April 2026. May through August 2026 supplied validation. September 1 through December 6 supplied the holdout. Promotion required a gain in validation, a positive lower bound on the holdout's 95% paired interval, and at least as many hits as V2 from November 27 onward. The interval resamples whole calendar weeks to account for dependence across markets and sides.

| Prediction | Selected candidate | Validation hit change / 2,982 | Holdout V2 → candidate / 2,218 | Holdout change and 95% interval | Nov 27–Dec 6 hit change / 228 |
| --- | --- | ---: | ---: | ---: | ---: |
| Both digits absent | 25% local 90-day frequency | −21 | 1,143 → 1,142 | −0.05 pp [−1.96, +1.82] | −4 |
| Both digits present | Pooled 365-day pair frequency | −2 | 110 → 134 | +1.08 pp [−0.14, +2.14] | +2 |
| One digit present | Local 730-day digit frequency | +4 | 622 → 606 | −0.72 pp [−3.15, +1.98] | −8 |

The pooled present-pair candidate gained 10 Open hits and 14 Close hits on the holdout. Its hit rate rose from 4.96% to 6.04%, with 2,000 of 2,218 picks changed. The validation result and the interval call for more evidence before switching to it.

## Reproduction

The replay used app version `1.0.48` at `4bdeda796c4521ba5a6e14a4d53f389f02af0e1d`. The [frozen chart snapshot](../2026-12-06/sutta-top5-1.0.44-charts.json.gz) was captured December 6, 2026 and has compressed SHA-256 `82a2a35d46849381a1d807750b56f8034134dbf2bff5ff57305e063c8848c68c`.

The pair forecasts and one-digit Close forecast use the pre-Open path. Adaptive one-digit Open can use earlier markets on the same date when the production schedule and model buffers permit it. Charts record result dates, so the replay infers availability from scheduled times. Model inputs are capped at 28 calendar months, with shorter prefixes where the August 2024 start of the snapshot limits coverage. The holdout withheld outcomes from this challenger selection. It is a historical replay, and some dates overlap earlier production research.

```powershell
$digitCharts = 'backtest_reports/2026-12-06/sutta-top5-1.0.44-charts.json.gz'
$digitLedger = Join-Path $env:TEMP 'dbboss-digit-picks.jsonl'
node scripts/replay-digit-picks.cjs $digitCharts 2025-10-01 2026-12-06 --legacy-present > $digitLedger
node scripts/evaluate-digit-picks.cjs $digitLedger --baseline-only
node scripts/evaluate-digit-picks.cjs $digitLedger
```
