# Open and Close Sutta Top 5 audit

## Results

The replay scored 2,577 matched draws in the primary window and 49 in the December snapshot extension. The screen compared 21 candidates for Open, 21 for Close before Open, and 25 for Close after Open. Every selected rule fell short of a repeatable three-percentage-point gain.

| Forecast | Selected candidate | Production | Candidate | Paired gain, pp | Weekly 95% interval, pp |
| --- | --- | ---: | ---: | ---: | ---: |
| Open | Equal blend of weekday frequency and V2 rank | 1,314 / 2,577 (50.99%) | 1,332 / 2,577 (51.69%) | +0.70 | −0.57 to +2.01 |
| Close before Open | Pooled offsets from the previous draw | 1,276 / 2,577 (49.51%) | 1,340 / 2,577 (52.00%) | +2.48 | −0.08 to +5.04 |
| Close after full Open | Pooled offsets from the previous draw | 1,327 / 2,577 (51.49%) | 1,341 / 2,577 (52.04%) | +0.54 | −1.62 to +2.58 |

| Forecast | April–August, 1,710 draws | September–October, 673 draws | November 1–26, 194 draws | November 27–December 1, 49 draws |
| --- | ---: | ---: | ---: | ---: |
| Open | +9 hits | +7 hits | +2 hits | 0 hits gained |
| Close before Open | +48 hits | +22 hits | −6 hits | 0 hits gained |
| Close after full Open | +5 hits | +11 hits | −2 hits | +6 hits |

The Close-before-Open candidate gained most of its hits in development. It estimates the distribution of the next Close relative to the previous Close and previous Open across markets. The rule gives the previous Close comparison three quarters of the weight. November reversed the edge. An earlier archival diagnostic also favored the older native rule on matched records. The offset candidate hit 1,161 versus 1,173 in 2,279 draws in 2025 and 468 versus 493 in 898 draws from January–March 2026. That comparison slices the archived native Top 6 to five and matches source outcomes at the digit level. [Archived forecasts](../../research/two_year_walkforward_v1/predictions.jsonl.gz)

The follow-up screen varied blend weights at 25%, 50%, and 75%, using ranks so the scale of a frequency estimate could not dominate the blend. It also tested a weaker offset from the same draw's known Open. The selected Close-after-Open blend gained 23 hits overall, or 0.89 pp, with a weekly interval of −1.33 to +2.97 pp. The other two selected candidates stayed the same. The pooled exponential-weight strategy changed the primary hit totals by −5 Open, +3 Close before Open and 0 Close after Open. Production still uses the original V2 ranks.

The [paired results](sutta-top5-results.json) contain the primary and refinement screens with block-level wins, losses and weekly intervals. The extension covers a single short calendar span, so its intervals have little value for extrapolating to future weeks.

## How the rankings evolved

The audit scanned all 938 commits reachable from the baseline on `main`, starting with the initial May commit. Of those, 101 touch the prediction modules, 32 touch the data path, and 441 touch research, reports or scripts. These groups overlap.

| Commit | Change that affects this audit |
| --- | --- |
| `613426d`, `c412173` | Initialized the Next.js application and calculator before the forecasting work began. |
| `aed6620`, `f2aa09b` | Added Python scraping and analysis, followed by the first app predictor. The app combined frequency, panel sequences and hand-tuned rules. |
| `5e21b40`, `865a4ad` | Added operator-behavior features and dedicated Sutta signals. The assumptions about operator choices came from chart patterns. The dataset contains no bet volumes, payouts by digit or operator choices. |
| `7255dc8`, `621cbb0`, `38d89a8` | Added dedicated Open, Close and Jodi modules. The old count-specific strategies were retired in favor of slicing a single ten-digit ranking. |
| `4410ac9`, `df297ac`, `eeb6b06` | Added causal, adaptive and forward-scoring studies. An independent-source Top 3 replay found 31.6% Open and 28.2% Close across 3,613 draws against a 30% uniform reference. |
| `f19eee7`, `b9f2b0a` | Switched the native engine to Open recency and Close cold frequency with previous-draw demotions. The reliability repair derives Sutta from actual panels. |
| `4e218c3`, `a94f3a1`, `c01faf9` | Built the separate combined analysis engine. The displayed V2 Suttas come from the panel distribution, with a native-rank blend for Monday–Thursday Close after a full Open. The native engine and the app's V2 selector denote different model layers. |
| `c6744a0`, `cd5d13b`, `71ccb1c` | Made combined V2 the UI default, applied the verified market calendar, and loaded Supreme Night history when selected. |

## Forecast and scoring rules

The baseline uses `buildCombinedAnalysis` from production commit `9728a2a`. Each forecast receives up to 28 calendar months of completed legal panels from strictly earlier dates. The after-Open forecast receives the original three-digit Open panel for the same draw. The scorer derives both actual Suttas from the panels and records a hit if the realized digit appears in the first five. It retains digit zero, uses the same rows for every comparison, and requires ten distinct digits in each full ranking.

The primary source contains 10,862 dated draws across 13 markets from March 2024 through November 26, 2026. The replay starts April 1, 2026. April–August is development, September–October is validation, and November 1–26 is the late comparison. The December 2 chart snapshot supplies the November 27–December 1 extension. The late and extension blocks have been used in other repository studies. Treat the measured differences as retrospective comparisons. Supreme Night lacks coverage in these snapshots. Missing dates remain absent and the after-Open results apply to full Open panels.

The experts use local and pooled digit distributions, weekday frequency, hot and cold 30-draw counts, previous-digit transitions, pooled modulo-ten offsets, the native ranking, and two full-Open Close conditioning rules. The study scores each expert directly and as an equal-weight blend with production's digit rank. Ties follow production order. The adaptive comparison uses exponential expert weights with a fixed learning rate of 0.15 and a 0.98 decay per scored date. It rewards a Top 5 hit and updates only once every market on the date has been scored. Pooled weights use the mean daily reward difference. Local weights track the same process within each market. A calibration variant estimates how often the actual digit lands at each V2 rank, using market-level and pooled counts from earlier dates. [Freund and Schapire](https://www.sciencedirect.com/science/article/pii/S002200009791504X)

A purely uniform draw gives every five-digit set a 50% hit probability. The chronological replay checks whether observed chart patterns improve on the production ranking. The paired interval resamples calendar weeks so all market-date differences in a sampled week stay together. [Tashman on rolling-origin evaluation](https://www.sciencedirect.com/science/article/pii/S0169207000000650)

## Verification plan

1. Replay the same source with a full ten-digit ranking at each cutoff. Keep Open, Close before Open and Close after the actual Open as separate endpoints.
2. Compare five-pick hits on the same events. Record the draws the candidate alone hit and the draws production alone hit. Require nonnegative development and positive validation results before examining late stability. Choose the largest validation gain and use development gains to resolve ties. Use three percentage points as the working target for each requested endpoint, with a positive paired interval for promotion.
3. For a candidate eligible for production, freeze its code and parameters and record both candidates and production predictions before future closes. Record pre-Open predictions before Open and full-Open Close predictions after the verified Open and before Close. Score consecutive completed draws with coverage visible by market, including Supreme Night as its chart history permits.
4. Verify legal history, future-row exclusion, same-day market-order independence, Sutta zero, the ten-digit permutation, identical prefixes for all copy counts, and consistency between live rankings and backtest scores. Run the existing V1/V2 verification, TypeScript, lint and build checks before any rollout.

## Forward verification

The [first registered batch](sutta-top5-forward-2026-12-05-pre.json) was recorded on December 4 at 23:49 IST. It contains 18 forecasts covering Open and Close before Open in nine markets, including Supreme Night. The first scoring run found all 18 outcomes pending. The forward test freezes the weekday blend for Open, the pooled previous-draw offset for Close before Open, and the 75% offset-rank blend for Close after verified Open. The registration code reproduced all three candidate hit counts on the original 2,577 draws.

The live collector uses the app's dated charts and result board. Each registration records both five-digit lists, the registration time, the draw date, the deadline, the candidate algorithm hash, and digests of the historical inputs. A pre-Open registration requires a dated board entry and no reported target result. The after-Open registration requires the chart and board to agree on the full Open panel and show a pending Close. The cutoff precedes the earlier configured event time by ten minutes. The scorer shows missing outcomes as pending and excludes an after-Open comparison when the registered panel and the final chart disagree. Commit and push each registry before its earliest cutoff so the remote provides evidence that the forecast existed before the draw.

```powershell
python scripts/forward-sutta-top5.py register pre YYYY-MM-DD registry-pre.json
python scripts/forward-sutta-top5.py register known YYYY-MM-DD registry-known.json
python scripts/forward-sutta-top5.py score registry-pre.json registry-known.json
node --test scripts/test-sutta-top5-live-input.cjs
python scripts/test-forward-sutta-top5.py
```

## Reproduction

```powershell
$chart = "backtest_reports/2026-11-29/weekday-panel-source.csv.gz"
$extension = "backtest_reports/2026-12-02/market-sync-source.json.gz"
node scripts/replay-sutta-top5.cjs $chart 2026-04-01 2026-11-26 > "$env:TEMP/sutta-top5-main.jsonl"
node scripts/replay-sutta-top5.cjs $extension 2026-11-27 2026-12-01 > "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/evaluate-sutta-top5.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/evaluate-sutta-top5.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl" --refinement
python scripts/test-evaluate-sutta-top5.py
node scripts/verify-analysis-versions.cjs
npm run verify:sutta-ranking
```

Use PowerShell 7 for UTF-8 redirected output. Supply market names after the end date to split the replay into independent processes. Pass the resulting files together to the evaluator. The extension uses the recent December snapshot for the production baseline and the original November chart as the common feature source for the added experts, ending November 26.
