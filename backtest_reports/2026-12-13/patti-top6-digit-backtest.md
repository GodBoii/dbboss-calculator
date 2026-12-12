# Four-week SP and DP Patti backtest

November 16 through December 11, 2026 (IST). All 20 Monday–Friday dates had results in all 14 app markets. Each model was scored on 280 market-days, with one Open and one Close panel per day for 560 primary results.

A pass means the actual three-digit panel appeared in the generated game. The primary comparison uses picks made before Open for both sides.

With the cap of 21, V1 passed 77 of 560 results (13.75%) and V2 passed 62 (11.07%). With Close refreshed after the published Open, V1 passed 76 of 560 (13.57%) across 69 market-days and V2 passed 75 (13.39%) across 70 market-days.

## Game rules

Start with all canonical SP and DP panels in the six highest-ranked Sutta houses. The Sutta is the last digit of the sum of the panel digits. Exclude any panel containing either of the two predicted-absent digits. Apply one of these present-digit rules.

- **Both present digits.** Require both picks to occur in the panel.
- **Either present digit.** Require at least one pick to occur in the panel.
- **Either digit, cap at 21.** Keep up to the first 21 eligible panels from that model’s own panel ranking.

A single unfiltered house has 21 SP and DP panels. Six houses start with 126 panels. The digit filters yield a variable number of candidates, so the capped game can contain fewer than 21. The absence filter takes precedence if a digit appears in both pairs. TP outcomes count as misses.

## V1 results

V1 uses the Analysis V1 Sutta rankings and the standalone present and absent pairs. The replay uses the displayed absence candidate even when the research gate is blocked. The gate returned CALL on 0 of 560 primary forecasts.

| Game | Open passes | Close passes | Total passes | Market-days with ≥1 pass | Market-days with both sides hitting | Mean pattis |
| --- | --- | --- | --- | --- | --- | --- |
| Both present digits | 8/280 (2.86%) | 7/280 (2.50%) | 15/560 (2.68%) | 15/280 (5.36%) | 0/280 (0.00%) | 4.3 |
| Either present digit | 49/280 (17.50%) | 54/280 (19.29%) | 103/560 (18.39%) | 93/280 (33.21%) | 10/280 (3.57%) | 34.5 |
| Either digit, cap at 21 | 34/280 (12.14%) | 43/280 (15.36%) | 77/560 (13.75%) | 69/280 (24.64%) | 8/280 (2.86%) | 20.3 |

| Week (IST) | Both-digit passes | Either-digit passes | Up-to-21 passes | Market-days with ≥1 up-to-21 pass |
| --- | --- | --- | --- | --- |
| Nov 16–20 | 3/140 (2.14%) | 30/140 (21.43%) | 24/140 (17.14%) | 20/70 (28.57%) |
| Nov 23–27 | 3/140 (2.14%) | 29/140 (20.71%) | 19/140 (13.57%) | 17/70 (24.29%) |
| Nov 30–Dec 4 | 2/140 (1.43%) | 19/140 (13.57%) | 13/140 (9.29%) | 11/70 (15.71%) |
| Dec 7–11 | 7/140 (5.00%) | 25/140 (17.86%) | 21/140 (15.00%) | 21/70 (30.00%) |

| Game | Pattis per result | Exactly 21 pattis | Empty games | SP passes | DP passes | Size- and type-matched random reference |
| --- | --- | --- | --- | --- | --- | --- |
| Both present digits | 0–6 | 0/560 | 67/560 | 14 | 1 | 2.31% |
| Either present digit | 0–42 | 14/560 | 17/560 | 78 | 25 | 16.57% |
| Either digit, cap at 21 | 0–21 | 530/560 | 17/560 | 75 | 2 | 11.93% |

Of the 530 primary forecasts with exactly 21 pattis, 74 passed (13.96%). After the actual Open panel was published, V1 Close passed 7/280 (2.50%) with both digits required, 54/280 (19.29%) with either digit, and 42/280 (15.00%) with the cap of 21.

[Download V1 forecasts, all candidate pattis, actual results and pass flags](v1-patti-results.csv)

| Market | Both-digit passes | Either-digit passes | Up-to-21 Open | Up-to-21 Close | Market-days with ≥1 up-to-21 pass |
| --- | --- | --- | --- | --- | --- |
| Sridevi | 1/40 | 5/40 | 0/20 | 3/20 | 3/20 |
| Time Bazar | 1/40 | 10/40 | 4/20 | 4/20 | 7/20 |
| Madhur Day | 1/40 | 8/40 | 1/20 | 3/20 | 4/20 |
| Milan Day | 0/40 | 6/40 | 2/20 | 2/20 | 4/20 |
| Rajdhani Day | 0/40 | 7/40 | 2/20 | 3/20 | 4/20 |
| Supreme Day | 2/40 | 10/40 | 2/20 | 5/20 | 6/20 |
| Kalyan | 1/40 | 9/40 | 5/20 | 2/20 | 6/20 |
| Sridevi Night | 2/40 | 11/40 | 4/20 | 6/20 | 8/20 |
| Kalyan Night | 3/40 | 9/40 | 5/20 | 3/20 | 7/20 |
| Madhur Night | 1/40 | 5/40 | 1/20 | 2/20 | 3/20 |
| Supreme Night | 0/40 | 2/40 | 2/20 | 0/20 | 2/20 |
| Milan Night | 2/40 | 9/40 | 2/20 | 4/20 | 5/20 |
| Rajdhani Night | 0/40 | 8/40 | 3/20 | 4/20 | 7/20 |
| Main Bazar | 1/40 | 4/40 | 1/20 | 2/20 | 3/20 |

## V2 results

V2 uses the Analysis V2 combined Sutta rankings at copy count six and its combined present and absent pairs.

| Game | Open passes | Close passes | Total passes | Market-days with ≥1 pass | Market-days with both sides hitting | Mean pattis |
| --- | --- | --- | --- | --- | --- | --- |
| Both present digits | 6/280 (2.14%) | 7/280 (2.50%) | 13/560 (2.32%) | 13/280 (4.64%) | 0/280 (0.00%) | 3.6 |
| Either present digit | 48/280 (17.14%) | 43/280 (15.36%) | 91/560 (16.25%) | 84/280 (30.00%) | 7/280 (2.50%) | 32.6 |
| Either digit, cap at 21 | 34/280 (12.14%) | 28/280 (10.00%) | 62/560 (11.07%) | 59/280 (21.07%) | 3/280 (1.07%) | 20.7 |

| Week (IST) | Both-digit passes | Either-digit passes | Up-to-21 passes | Market-days with ≥1 up-to-21 pass |
| --- | --- | --- | --- | --- |
| Nov 16–20 | 3/140 (2.14%) | 17/140 (12.14%) | 11/140 (7.86%) | 10/70 (14.29%) |
| Nov 23–27 | 4/140 (2.86%) | 28/140 (20.00%) | 19/140 (13.57%) | 18/70 (25.71%) |
| Nov 30–Dec 4 | 4/140 (2.86%) | 23/140 (16.43%) | 15/140 (10.71%) | 15/70 (21.43%) |
| Dec 7–11 | 2/140 (1.43%) | 23/140 (16.43%) | 17/140 (12.14%) | 16/70 (22.86%) |

| Game | Pattis per result | Exactly 21 pattis | Empty games | SP passes | DP passes | Size- and type-matched random reference |
| --- | --- | --- | --- | --- | --- | --- |
| Both present digits | 0–6 | 0/560 | 150/560 | 11 | 2 | 1.94% |
| Either present digit | 0–41 | 68/560 | 6/560 | 64 | 27 | 15.67% |
| Either digit, cap at 21 | 0–21 | 514/560 | 6/560 | 58 | 4 | 11.51% |

Of the 514 primary forecasts with exactly 21 pattis, 58 passed (11.28%). After the actual Open panel was published, V2 Close passed 6/280 (2.14%) with both digits required, 53/280 (18.93%) with either digit, and 41/280 (14.64%) with the cap of 21.

[Download V2 forecasts, all candidate pattis, actual results and pass flags](v2-patti-results.csv)

| Market | Both-digit passes | Either-digit passes | Up-to-21 Open | Up-to-21 Close | Market-days with ≥1 up-to-21 pass |
| --- | --- | --- | --- | --- | --- |
| Sridevi | 0/40 | 7/40 | 2/20 | 2/20 | 4/20 |
| Time Bazar | 1/40 | 7/40 | 3/20 | 2/20 | 5/20 |
| Madhur Day | 3/40 | 12/40 | 3/20 | 5/20 | 8/20 |
| Milan Day | 1/40 | 7/40 | 3/20 | 2/20 | 5/20 |
| Rajdhani Day | 1/40 | 6/40 | 1/20 | 2/20 | 3/20 |
| Supreme Day | 0/40 | 6/40 | 3/20 | 2/20 | 4/20 |
| Kalyan | 1/40 | 5/40 | 1/20 | 2/20 | 3/20 |
| Sridevi Night | 1/40 | 3/40 | 1/20 | 0/20 | 1/20 |
| Kalyan Night | 0/40 | 4/40 | 1/20 | 2/20 | 3/20 |
| Madhur Night | 0/40 | 7/40 | 4/20 | 0/20 | 4/20 |
| Supreme Night | 3/40 | 9/40 | 4/20 | 3/20 | 6/20 |
| Milan Night | 2/40 | 5/40 | 3/20 | 0/20 | 3/20 |
| Rajdhani Night | 0/40 | 11/40 | 5/20 | 5/20 | 9/20 |
| Main Bazar | 0/40 | 2/40 | 0/20 | 1/20 | 1/20 |

## Replay and sources

The replay ran the production prediction functions from app version 1.0.64 at commit 2859e9d. Each forecast used completed chart rows strictly before the target date, with the app’s 28-calendar-month cutoff and fitted market pool. The after-Open Close runs additionally used that day’s actual Open panel. V1 kept its prior-history digit pairs and used its full Jodi Close order for the cap. V2 recomputed its Close Sutta, digit pairs and panel order.

The actual panels came from the checked-in chart snapshot and a refresh through the same chart route used by the app. All overlapping completed results agreed. The refresh supplied December 10 and 11 for every market and was captured at 2026-12-12T21:41:20.043Z (UTC). [Frozen chart snapshot](../2026-12-10-digit-extension-charts.json.gz) · [Chart route inputs](../../src/lib/analysis-markets.ts) · [DPBOSS Main Bazar chart](https://dpboss.tax/panel-chart-record/main-bazar.php)

The random reference uses the same number of SP and DP picks as each forecast, drawn uniformly within each type. For each result its expected match probability is the SP count divided by 120 on an SP outcome, the DP count divided by 90 on a DP outcome, and zero on a TP outcome. The mean over all 560 primary results is descriptive.

The four-week result is a replay of the current model code over historical draws. Model tuning and this replay window can overlap. Pass rates measure exact panel coverage.
