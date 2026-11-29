# Monday–Thursday V1 and V2 panel audit

## How the models evolved

| Git change | What it introduced |
| --- | --- |
| `f2aa09b` | The first TypeScript predictor scored panels with frequency and hand-tuned rules for sequences, triples, Sutta droughts, payday timing and market volume. Its assumptions about operator behavior were hypotheses. |
| `56ff55f`, `9108122`, `90c7733` | Added DP-specific scoring and split the predictor into model modules. |
| `cfa0eb5`, `924abe8` | Added a 220-panel conditional-logit ranker for V1 Open and Close after declared Open, and a separate 90-panel conditional-logit DP ranker. The earlier Close ranker remained active before Open. |
| `a94f3a1`, `4e218c3` | Introduced V2 weights per forecast channel and pick budget, combining panel, DP, Sutta and digit signals. |
| `93f8f45`, `6e9b0ab` | Added selective V2 rules for Sridevi Open and Rajdhani Night pre-Open Close SP. |

## Replay

The audit scored 1,016 completed Monday–Thursday draws across 13 markets from July 6 through November 26, 2026, using India calendar dates. Each forecast had the preceding 28 calendar months of available history. Full Open was supplied only to the post-Open Close forecast. Friday through Sunday draws remained eligible as prior history. The [November source audit](../2026-11-26/v2-panel-50-backtest.md) documents the chart identity checks, recent source gaps and Supreme Night exclusion.

Each panel Top-10 attempt used every completed outcome. SP-30 and DP attempts used outcomes of the matching type, with V1 DP evaluated at its existing 30-pick budget and V2 DP at its existing 20-pick budget. V1's SP baseline came from filtering its previous full panel order to the first 30 SPs, since V1 had no separate SP list.

The candidate screen compared model orderings, pooled frequency, local frequency, weekday subsets, recent frequency and rank blends. The periods were July 6–August 31, September 1–October 31, and November 1–26. November was a stability check during selection. These are retrospective results with model selection on the evaluated periods, and some dates overlap earlier V2 research. They do not establish prospective gains.

The earlier 500-variant V2 study found no significant improvement after adjusting for multiple comparisons. This audit uses the same fixed pick budgets, focuses on the requested weekdays and tests smaller ranking changes against the live versions. [Earlier V2 study](../../research/combined_prediction_v5/REPORT.md)

## Changes adopted

| Version and list | July–August | September–October | November | All periods |
| --- | ---: | ---: | ---: | ---: |
| V1 Open SP-30 | 84 → 85 / 324 | 88 → 90 / 313 | 26 → 27 / 97 | 198 → 202 / 734 |
| V1 pre-Open Close Top-10 | 24 → 28 / 429 | 18 → 28 / 440 | 8 → 10 / 147 | 50 → 66 / 1,016 |
| V1 pre-Open Close SP-30 | 67 → 66 / 303 | 84 → 87 / 323 | 22 → 28 / 107 | 173 → 181 / 733 |
| V1 post-Open Close SP-30 | 72 → 72 / 303 | 76 → 90 / 323 | 31 → 38 / 107 | 179 → 200 / 733 |
| V2 pre-Open Close Top-10 | 23 → 28 / 429 | 27 → 28 / 440 | 9 → 10 / 147 | 59 → 66 / 1,016 |

- Before Open, both versions rank Close Top-10 by exact-panel frequency across the other markets in the established pool.
- V1 Open SP and pre-Open Close SP use 75% of the existing SP rank and 25% of a frequency rank. Open uses the local count plus 0.9 times the local count on the target weekday and 0.12 times the pooled count. Pre-Open Close uses twice the count across the last 180 local draws plus 0.12 times the pooled count. Post-Open Close SP gives equal weight to the existing conditioned rank and the pooled frequency rank.
- V1 requires 180 complete local draws. Both versions require at least 1,000 complete pooled draws for weekday adjustments.
- Candidate gains for Open Top-10, post-Open Close Top-10, V2 SP and DP failed to persist across periods or were too small to justify replacing the existing lists. Friday–Sunday forecasts remain available, including the new V1 SP display with its baseline ranking.

| Baseline list retained | Open | Close before Open | Close after Open |
| --- | ---: | ---: | ---: |
| V1 Top-10 | 73/1,016 | See adopted change | 62/1,016 |
| V1 DP-30 | 105/279 | 94/280 | 100/280 |
| V2 Top-10 | 77/1,016 | See adopted change | 75/1,016 |
| V2 SP-30 | 229/734 | 182/733 | 220/733 |
| V2 DP-20 | 75/279 | 70/280 | 73/280 |

## DP input and runtime

V1 now passes an explicitly known Open panel directly to Close DP. Previously the DP model saw the declared Open only through an Open-only chart row. In the replay, the same fitted V1 Close DP model produced 100/280 hits with the known Open and 94/280 without it at the 30-pick budget. Performance varied across periods. That comparison measures how the input affects the model, and the old live chart path already supported the input.

The pooled DP model now counts eligible panels directly from date-deduplicated histories. V2 uses one DP calculation for the forecast, including when the full Open is known. Against the original Git implementation, both DP sides, all scores, and digit-pair outputs matched on 112 November market-dates before and after Open. The median of three batch timing runs dropped from about 62 to 33 milliseconds per DP call on the local workstation. This timing covers the DP function, with no end-to-end browser latency claim.

## Reproduce

Run `node scripts/weekday-panel-backtest.cjs` with the bundled [frozen chart snapshot](weekday-panel-source.csv.gz). The command emits one JSON record per market-date with paired baseline and current hits. The snapshot contains public completed chart rows from March 6, 2024 through November 26, 2026. The uncompressed SHA-256 is `7fc81ab554d12af8cf28830dbe57ef6435c0ce049f9737f1894f6ec5af2ff36c`. The replay follows a rolling forecasting origin. [Forecasting: Principles and Practice, time-series cross-validation](https://otexts.com/fpptr/tscv.html)
