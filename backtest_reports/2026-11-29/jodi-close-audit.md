# Jodi Close after a declared Open panel

The replay scored 1,028 Monday–Thursday market draws from July 6 through November 26, 2026, in India time. Each forecast received only the 28-month history available before its target date and, for the after-Open forecast, that day's actual full Open panel. A panel hit requires an exact match in the 10 displayed Jodi Close picks. A Sutta hit requires the Close digit to appear in the first six. With the Open digit known, that same Sutta result measures the six Jodis with the declared Open digit as their first digit.

| Forecast | Before Open | Previous after Open | Updated after Open |
| --- | ---: | ---: | ---: |
| V1 Close panel Top-10 | 66/1,028 (6.42%) | 62/1,028 (6.03%) | 69/1,028 (6.71%) |
| V1 Close Sutta Top-6 | 645/1,028 (62.74%) | 645/1,028 (62.74%) | 645/1,028 (62.74%) |
| V2 Close panel Top-10 | 66/1,028 (6.42%) | 75/1,028 (7.30%) | 75/1,028 (7.30%) |
| V2 Close Sutta Top-6 | 618/1,028 (60.12%) | 629/1,028 (61.19%) | 649/1,028 (63.13%) |

## What changed

- V1 Jodi Close Top-10 now uses 75% of the rank from the existing Open-aware panel model and 25% of the V2 Close panel rank. The V2 rank starts with its dedicated Top-10 and uses its full panel order for the remaining candidates. The route ran on 159 November draws and went from 8 hits to 9.
- V2 Close Sutta now uses 25% of the combined Close Sutta rank and 75% of the native Close Sutta rank when the full Open panel is known. It gained 5 hits in November, from 96 to 101 in 159 draws. The updated scores are relative rank ratings.
- V1 manual Open entry now targets the original India date when the unconditioned app view has already rolled forward after a complete result. Jodi inputs exclude the target day's Close and accept equivalent spellings of the same unordered Open panel.
- Candidates for V1 Close Sutta and V2 Close Top-10 produced inconsistent development and validation results. The weekday rank blends apply Monday through Thursday. Forecasts remain available Friday through Sunday.

## Replay and data

July 6–August 31 supplied development results. September–October supplied validation results. The screen compared rank blends at 25%, 50%, 75%, and 100% against local and pooled frequencies, conditional frequencies, recency, and the other model's ranks where applicable. A new rule needed a nonnegative development result and a validation gain. The reported November comparison uses the selected recipes and is small. All figures are historical replays, and the inherited production models may include dates from earlier studies.

The replay uses the [weekday chart snapshot](weekday-panel-source.csv.gz). The [November source audit](../2026-11-26/v2-panel-50-backtest.md) documents chart coverage. The earlier daily study's corroborated alternate outcomes supplied 12 score-only rows for Rajdhani Day and Madhur Night. Those rows were excluded from forecast history at every date. Supreme Night remained disabled. The two daily PDF slices scored 52 draws for November 16–19 and 47 for November 23–26 using this snapshot.

Run `node scripts/jodi-close-backtest.cjs` from the repository root. Each output row contains the before-Open, previous after-Open and updated after-Open hits on the same market-date.
