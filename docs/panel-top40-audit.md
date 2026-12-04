# Open and Close Top 40 panel audit

The forecast target is an exact three-digit panel match within 40 unique legal picks. Open, Close before Open, and Close after a declared full Open are three different forecast times. Sutta remains the digit obtained from a panel's sum modulo 10.

## How the predictor got here

| Git history | Prediction change |
| --- | --- |
| `613426d`, `c412173`, `aed6620`, `f2aa09b` | The May 17 calculator acquired scraper research and the first TypeScript Analysis predictor. It scored sequences, recency, drought, timing and other hand-weighted patterns. |
| `56ff55f`, `9108122`, `90c7733`, `5e21b40` | DP gained a separate ranker, the predictor was split into modules and outcome-derived operator psychology features were added. |
| `b338b4e`, `866d5b0`, `50c2434`, `b5ebf9d`, `9978199` | July and August research tested Top 30/40/60, hierarchical allocation, cross-market routing and frozen prospective forecasts. There was a historical Top 40 output contract. Several market-specific gains failed when the recipe was frozen and evaluated later. |
| `cfa0eb5`, `924abe8`, `a94f3a1`, `4e218c3` | The Top 10 panel and dedicated DP conditional-logit models fed V2, which adds channel- and budget-specific weights for panel, Sutta, digit and DP signals. |
| `6e9b0ab`, `b6e25eb`, `f6c4cf4` | V2 adopted selective market rules and pooled weekday Close picks. Its combined copy filled overlaps to yield 10 unrestricted, 30 additional SP and 20 additional DP panels. |
| `03577ab`, `d73c57b`, `cd5d13b` | V2 added fitted weekday Close, fitted Open DP, and operating-date resolution. The fitted Close model and the mixed 60-panel list had separate copy controls. |

The [July prospective study](../research/panel_top60_prospective_v2/REPORT.md) rejected its frozen challengers when the apparent gains failed to repeat on corroborated outcomes. The [November fitted Close study](../research/v2_weekday_1000/JOINT_REPORT.md) found gains at 60 on reused historical data. Its Open recipe was available for a 40-panel replay. Neither study alone answered which panels to keep at the new budget.

## Test and verification plan

1. Define the same-budget control before comparing variants. Keep the existing Top 10, then add 20 eligible SP and 10 eligible DP picks from their respective rankings. Fill overlaps from eligible lower ranks. Keep the existing merged 60 and fitted Close 60 as reference points. Simply taking the first 40 of the mixed copy would preserve the entire SP block and none of its dedicated DP block.
2. Replay the published V2 code on frozen chart snapshots. Validate canonical panels, date ranges and duplicate outcomes. Supply only earlier dates within the 28-calendar-month cutoff. Reveal the target's Open panel only to the known-Open Close replay. Score exact panel membership and report each situation separately.
3. Compare alternative SP and DP allocations, the full V2 order, pooled or market frequency, weekday and recent-window frequency, fitted panel models, rank blends, and multiplicative-weights experts. Update expert scores after every target date, once all forecasts for that date have been generated. The July–August development block screens feasibility and September–October chooses eligible policies. November 1–24 and November 25–December 1 then measure the selected policies. Several prior repository studies saw some of these outcomes, so the audit remains retrospective. [Rolling-origin evaluation](https://www.sciencedirect.com/science/article/pii/S0169207000000650) · [Multiplicative-weights online learning](https://www.sciencedirect.com/science/article/pii/S002200009791504X)
4. Report paired gains and losses, weekly block intervals, market variation, and the difference from the old 60-pick lists. Repeat the production copy and accuracy tests on supported weekdays, fallback days, Sutta-only Open input, and full declared Open. Verify legal uniqueness, input-order determinism, future exclusion and untouched component rankings.
5. Freeze the exact shipped rule and log subsequent predictions with market, target date, forecast time and panel list before observing results. Score against the 40-pick control on identical market dates and recheck the three channels separately. Use paired, week-block uncertainty and retain low-volume markets in the per-market table. This is the prospective check for durability.

An operator with a live bet book could make strategic choices about liability. The available charts contain published results and provide no observed wagers or payout liabilities at forecast time. The experiment applies game theory to choosing among competing ranking experts using their observed historical payoffs. It does not impute betting pressure from the outcomes.

## Replay results

The replay covered 1,613 completed draws across 13 markets from July 1 through December 1, 2026. Supreme Night was absent from the frozen sources. The final audit contains 252 of those draws and includes the recent 75-draw regression snapshot. The sample has some missing chart dates, so all comparisons use paired outcomes from the same source rows.

| Forecast | Top 40 control, all draws | Implemented Top 40, all draws | Top 40 control, final audit | Implemented Top 40, final audit | Legacy mixed 60, final audit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open | 412/1,613 (25.54%) | 453/1,613 (28.08%) | 52/252 (20.63%) | 57/252 (22.62%) | 82/252 (32.54%) |
| Close before Open | 342/1,613 (21.20%) | 419/1,613 (25.98%) | 51/252 (20.24%) | 73/252 (28.97%) | 83/252 (32.94%) |
| Close after full Open | 411/1,613 (25.48%) | 474/1,613 (29.39%) | 64/252 (25.40%) | 66/252 (26.19%) | 80/252 (31.75%) |

- Open and Close after a declared Open use the Top 10 plus 30 additional SP panels. This preserves the existing order and captures the strongest simple allocation from September–October. The audit gain was +1.98 points for Open and +0.79 for Close after Open. Paired weekly intervals were −0.51 to +4.41 and −2.79 to +3.46 points.
- Close before Open uses fitted Close on eligible dates and the unrestricted V2 ranking elsewhere. The final audit favored this route over the development-selected SP allocation. This choice used the audit results and needs prospective confirmation. Its audit gain was +8.73 points, with a descriptive paired weekly interval of +1.23 to +13.76 points. On the 178 draws eligible for the fitted model, dropping from fitted 60 to fitted 40 reduced hits from 76 to 52.
- The frozen marginal Open fit added nine hits in the final audit but lost 24 in development. The multiplicative-weight and learned stacking variants did not improve both later blocks enough to replace the simpler shortlist rules. Retaining part of the pre-Open ranking in the post-Open forecast was promising in the late blocks but had smaller gains in selection.

The 40-panel lists use one third fewer picks per draw. The old 60-panel baselines retained higher raw hit rates on the final audit. The stronger result is the same-budget comparison, especially before Open on Close. Open and Close after Open still need a fresh cohort to establish their gains reliably. [Per-policy results and per-market audit](../backtest_reports/2026-12-04/panel-top40-results.json)

## Reproduce

Run from the repository root. Each shard emits JSON Lines to standard output. The scorer reads all shards and the optional frozen Open fit. The stack experiment is separate from the production ranking.

```powershell
node scripts/replay-panel-top40.cjs 2026-07-01 2026-12-01 0 1 > replay.jsonl
python research/v2_weekday_1000/top40_open.py open-fit.json
node scripts/score-panel-top40.cjs open-fit.json replay.jsonl > score.json
python research/v2_weekday_1000/top40_stack.py stack.json replay.jsonl
node scripts/verify-analysis-versions.cjs
npx tsc --noEmit
npm run lint
npm run build
```

Start the app on port 3108 and run `node scripts/verify-panel-top40-browser.cjs` with Playwright and Chrome available. The browser test uses frozen charts, copies Open, Close and Jodi Close by keyboard, checks the 40 legal unique panels and checks all three Stats entries at mobile and desktop widths. Set `PLAYWRIGHT_MODULE` if Playwright is installed outside this repository.
