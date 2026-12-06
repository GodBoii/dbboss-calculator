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

A separate December 2–4 historical replay scored 35 completed app-chart draws after the original December 1 cutoff, including three Supreme Night draws. The frozen forward rules scored 20 versus 21 for Open, 21 versus 19 for Close before Open and 20 versus 19 for Close after Open. It used the December 5 chart capture at 00:01 IST and excluded uncompleted rows. These draws predate the live registration.

The later finalists were also evaluated separately on the tracked 00:05 IST chart capture. Across all 35 completed draws, each finalist hit 16 times. V2 hit 21 for Open and 19 for each Close route. The evaluator used the prospective recipe code, verified every market-date and outcome, and preserved the snapshot hash. Both captures describe the same three target dates. They cannot be added as independent observations. [December finalist results](sutta-top5-finalists-december.json)

```powershell
python scripts/forward-sutta-top5.py register pre YYYY-MM-DD registry-pre.json
python scripts/forward-sutta-top5.py register known YYYY-MM-DD registry-known.json
python scripts/forward-sutta-top5.py score registry-pre.json registry-known.json
node --test scripts/test-sutta-top5-live-input.cjs
python scripts/test-forward-sutta-top5.py
```

For the December 5 cohort, the one-day collector waits for the official after-Open windows, uses the same board and chart checks, and commits each batch before its earliest cutoff. It retries the same frozen file after a transient Git failure while time remains and records a receipt when the remote push finishes in time. The final score runs 40 minutes after the latest registration cutoff, with the names of the registries that were scored.

```powershell
$report = "backtest_reports/2026-12-04"
node scripts/watch-sutta-top5.cjs 2026-12-05 $report "$report/sutta-top5-forward-2026-12-05-pre.json"
node --test scripts/test-watch-sutta-top5.cjs
```

## Context model and older history

A conditional-logit model assigned weights to each digit's recency, weekday frequency, repeats, modulo-ten offsets and agreement between the V2 and native ranks. Each fit used outcomes from completed calendar weeks before the forecast week. With a 240-draw warmup, 2,288 primary draws were eligible. The selection rule retained V2 for Open and Close after Open. The selected Close-before-Open model went from 1,136 to 1,171 hits, a gain of 1.53 percentage points with a weekly interval of −2.38 to +5.49. It lost three hits in November and four in the 49-draw extension.

A separate model fit used 15,894 draws dated 2020–2025 across 11 markets, after the first 180 complete draws in each market. The archive passed 6,085 full-panel comparisons with the November snapshot. Training used chart features alone. Tests used frozen coefficients and updated those features with strictly earlier rows for each 2026 target. [Earlier chart snapshot](sutta-top5-transfer-source.json.gz)

| Forecast | Selected transfer policy | Primary change | November change | Extension change |
| --- | --- | ---: | ---: | ---: |
| Open | Retain V2 | 0 | 0 | 0 |
| Close before Open | 75% archive rank blend | +66 / 2,577 | −6 / 194 | −7 / 49 |
| Close after full Open | Archive ranking | +15 / 2,577 | −1 / 194 | 0 / 49 |

Additional training history improved the aggregate pre-Open Close result by 2.56 points, with a weekly interval of −0.28 to +5.41. Its late loss and the weak results for Open and after-Open Close leave the registered candidates as the forward comparison. The [context and transfer results](sutta-top5-context-results.json) include every recipe and paired count.

## Previous-date cross-market signals

The cross-market study estimated modulo-ten offsets using other markets' Open and Close digits from the previous calendar date. Each offset estimate used a rolling 365-day window, subtracted the expected counts implied by the markets' separate digit frequencies, and required at least 60 matched draws. Missing prior-day data contributed no signal. The study avoided any assumption about the order of publication within the target date.

A 50% blend with V2 added 23 of 2,577 Close-before-Open hits, including ten in late November. Adding one quarter of the cross-market rank to the frozen Close-before-Open candidate produced 1,351 hits versus 1,276 for V2, a gain of 2.91 points. Its paired weekly interval was +0.34 to +5.61 points. The blend lost four hits in late November, and validation favored the already registered candidate by two hits. Both Open blends and both after-Open blends lost hits relative to their registered candidates on the full replay. The [cross-market results](sutta-top5-cross-market-results.json) are exploratory and reuse the earlier dates.

The registered recipes disagree with V2 on whether a draw hits in about 18% of Open, 50% of Close-before-Open and 36% of Close-after-Open forecasts in the primary replay. At those rates, an independent-draw normal approximation for 80% power at a true three-point gain, with a two-sided 5% family error across three comparisons, gives about 2,100, 5,800 and 4,100 paired draws respectively. These counts give the scale of the forward comparison. Market and time dependence affect precision, so the paired weekly analysis still matters.

## Same-day publication evidence

The documented board date override returned the same December 3 Sridevi result for requests dated December 1, November 15, September 1, and July 1. The provider's history endpoint returned HTTP 401 without a key. Inside the app, the public live route serves active-date results. The internal monitor retains separate phase confirmation events, which would provide a better historical source if an authorized export is available. [Provider API documentation](https://sattamatkaapi.live/docs)

The phase collector records when a verified result was actually observed. A completed row establishes that its Open and Close were both available by the capture time. The replay uses a sample only if it was captured strictly before the forecast cutoff, excludes the target market, and uses the last value visible at that time if a source issues a correction. The first [overnight sample](sutta-top5-phase-2026-12-05T0008-ist.json) confirms the December 4 Main Bazar Open at 00:08 IST on December 5. That sample arrived after the 00:00 IST forecast cutoff and was excluded from the earlier context.

```powershell
node scripts/sutta-top5-phase-observations.cjs capture phase-snapshot.json
node scripts/sutta-top5-phase-observations.cjs context 'Main Bazar' 2026-12-04 '2026-12-05T00:00:00+05:30' phase-snapshot.json
node --test scripts/test-sutta-top5-phase-observations.cjs
```

## Testing changes to the fifth pick

Each specialist nominated one digit outside V2's Top 5 to replace its fifth pick. This kept the first four digits fixed and let the online policies learn from exactly two outcomes per proposed swap: a hit gained when the challenger occurred and a hit lost when the original fifth pick occurred. The pooled policy grouped prior evidence by how much V2 and the native ranking agreed. The local policy added evidence from the current market, with 10% of the pooled evidence. Both updated after all predictions for the date.

The selected local Open policy gained six hits on 2,577 draws and lost two in the 49-draw extension. Swapping in the native expert's preferred digit gained 39 pre-Open Close hits, or 1.51 points, with a weekly interval of 0.00 to +3.13 points. It tied V2 in late November and lost two hits in the extension. Neither online policy changed any after-Open Close forecast, and none of the unconditional swaps improved that endpoint on the primary replay. [Fifth-pick results](sutta-top5-boundary-results.json)

## Close conditioning on the full Open panel

V2 gained 51 hits on 2,577 paired draws when it received the full Open panel, rising from 1,276 before Open to 1,327 after Open. The lift was concentrated in April–October. In late November the ranking after Open lost four hits relative to the ranking before Open.

The specialist estimated Close frequencies from the two years before each target. It tested whether a known Open's panel kind, digit overlap, or exact panel adds information within the same Open Sutta. The Sutta-only specialist lost 28 hits versus V2 after Open. Adding shared digits recovered 12 of those hits. Kind and exact-panel conditioning lost 43 and 56 hits versus V2 when used alone. Retaining three quarters of the V2 rank brought the best blend within two hits of V2. A blend with the before-Open V2 rank gained three primary hits and lost twelve in development. No recipe cleared both development and validation. [Full Open panel results](sutta-top5-open-panel-results.json)

## Close when only the Open digit is known

On 528 paired draws from October 1 to November 26, the digit-only route hit 267 times (50.57%). Before Open hit 258 (48.86%) and the full-panel route hit 269 (50.95%). In late November, digit-only hit 107 versus 100 before Open and 96 with the full panel. Two blends of the before-Open and digit-only ranks scored 261 and 263 overall. [Digit-only results](sutta-top5-open-digit-results.json)

V2 previously scored historical adjusted Close and Jodi accuracy with the full Open panel even when the visible forecast used only its digit. The worker now matches historical Sutta input to the live input. While a different input is being evaluated, the app hides the previous Sutta accuracy. This change corrects the reported metric. The rankings and the full-panel Top 40 backtest keep their existing model rules.

## Panel type and Sutta accuracy

The legal panel list has exactly 12 SP panels, nine DP panels, and one triple for each Sutta digit. A shift in the mix can therefore help only when the observed digit distribution within a kind differs from uniform. The study estimated those distributions from prior local, pooled, and weekday counts. An adaptive version changed the mixture using the last 30 draws, the previous kind, and the known Open kind when available.

At the five-digit budget, the adaptive mixture lost 27 Open and 51 Close-after-Open hits and gained nine Close-before-Open hits on 2,577 draws. Its pre-Open Close gain reversed by nine hits in September–October. Applying only the adaptive adjustment to V2 gained four Open hits in development and zero in both later blocks. The same adjustment produced zero net Close-before-Open hits and lost two Close-after-Open hits. The screen retained V2 for all three endpoints. [Panel mixture results](sutta-top5-panel-mixture-results.json)

## Where the frozen candidates gained hits

Sridevi Night contributed all 18 net Open hits in the primary replay. The other 12 markets together broke even. The pre-Open Close candidate gained in ten markets and lost in three. Its largest net gains were Rajdhani Day at +16, Kalyan Night at +14 and Time Bazar at +13. The after-Open candidate gained 13 hits each in Sridevi Night and Supreme Day, and lost 11 in Madhur Day.

Two weekly selectors used the candidate only when earlier wins were sufficiently ahead of earlier losses in that market. One used local results alone. The other also used 5% of pooled evidence. The latter gained 16 Open, 15 pre-Open Close and 12 after-Open Close hits over V2. These lifts were smaller than the frozen candidates' pooled gains. A timing test changes a week's labels and verifies that forecasts for that week stay identical. [Market-level results](sutta-top5-market-robustness-results.json)

A January–March replay on 313 draws from four selected markets checked whether the later gains also appeared earlier. Sridevi Night's Open candidate lost two hits in 88 draws. Close before Open gained eight in Rajdhani Day, three in Time Bazar, three in Sridevi Night, and lost six in Kalyan. The concentration in a few markets makes a broad production change difficult to justify. These market checks are retrospective.

## Patterns over several completed draws

An offset learner used 1, 2, 3, 5, or 7 prior completed draws, with partial pooling of the target market and all markets. The Open mixture gained 33 of 2,577 primary hits (+1.28 points). For Close before Open, the rule based on the seventh previous draw gained 74 hits (+2.87 points), including seven in late November. Its paired weekly interval still included zero, and on 313 selected January–March draws the Open mixture lost three and the Close rule lost six. The weekly expert-weight blend added 18 Close-after-Open hits in the primary window and six in the 49-draw extension. It trained its weights exclusively on completed earlier weeks. [Draw-lag results](sutta-top5-draw-lags-results.json)

The expanded January–March verification covered all 986 chart draws across 13 markets. Both the registered Close-before-Open rule and the seventh-draw rule hit 514 times versus 488 for V2. Each gained 2.64 percentage points on the same denominator, with weekly intervals that included zero. The 313-draw subset had missed that pooled gain. The registered Open and after-Open Close rules each lost 21 hits, and the Open lag mixture lost eight. This earlier retrospective block gives Close before Open a stronger case for the prospective test and weakens the case for deploying the two other challengers. [All-market January–March results](sutta-top5-earlier-all-markets.json)

An equal blend of the two Close offset estimates before ranking hit 1,924 of 3,612 draws (53.27%), versus 1,789 (49.53%) for V2. This is a gain of 3.74 percentage points, with a paired weekly interval of +1.44 to +6.10 points. The net gains were +37 in January–March, +58 in development, +31 in validation, +8 in late November, and +1 in the extension. In January–March alone, each component hit 238 draws the other missed, with equal overall hit totals. The blend was explored after inspecting the component results on these same dates. It is a candidate for prospective Close-before-Open verification. [Paired Close combination results](sutta-top5-close-combination.json)

The [first frozen blend cohort](sutta-top5-close-blend-forward-2026-12-05.json) contains nine December 5 Close forecasts. It was registered shortly after midnight using the current charts while the public board rolled over to the new date. Every market had a recent complete draw and no target-day chart result. The scorer found all nine outcomes pending. The blend has its own protocol so these results cannot be combined with the original candidates as if they came from the same model.

## Combining Open specialists

An equal-rank blend of V2, native recency, weekday frequency, and multi-draw offsets gained 44 hits on the 3,612-draw replay. It reached 1,901 hits (52.63%) versus 1,857 (51.41%) for V2. The paired weekly interval was −0.27 to +2.70 points. Five fewer hits in January–March and 41 more in April–August show where the apparent overall lift came from. The simpler V2 and native recency blend gained 30 hits overall (+0.83 points), with a weekly interval of +0.06 to +1.63, and lost hits in September–October and the December extension. These are exploratory comparisons on reused dates. [Paired Open combination results](sutta-top5-open-combination.json)

The four-model blend was frozen for nine December 5 Open draws before the first deadline. The live recipe reproduced all 1,901 hits on the historical files. The initial prospective score found all nine Open outcomes pending. [Open blend registry](sutta-top5-open-blend-forward-2026-12-05.json)

## Updating the offset blend after Open

The strongest after-Open experiment applied a small pooled adjustment for the observed Open digit to the one- and seven-draw Close blend. It hit 1,936 of 3,612 draws (53.60%), versus 1,891 (52.35%) for V2 after receiving the full Open panel. The gain was 1.25 points, with a paired weekly interval of −0.84 to +3.30 points. It gained 12 hits over the unchanged offset blend and lost 27 versus V2 in January–March. Combining the offset rank directly with V2's full-panel rank gained 31 overall and lost 20 in that earlier window. The replay gives no consistent basis for replacing the full-panel V2 ranking. [After-Open update results](sutta-top5-close-update-results.json)

The after-Open update has its own one-day collector. It uses the Sutta from the full Open panel agreed by the chart and board, compares against V2 with that same full panel, and uses the original registration and publication cutoffs. If the stored outcome later reports a different Open panel, the scorer excludes that draw. The prospective recipe reproduced the 1,936 historical hits.

When the primary chart has no target-day row, the Sutta collector can corroborate the board against the app's independent chart. The market must first pass the app's existing historical identity check. The sources must agree on the legal Open panel and both must still show Close as pending. The collector rechecks the board before emitting the forecast. This fallback verified Madhur Day's Open in time to publish both after-Open forecasts before the December 5 cutoff. Earlier markets that closed while collection was offline were excluded.

```powershell
node scripts/watch-sutta-top5.cjs 2026-12-05 "$report" --close-update-only
python scripts/test-forward-sutta-close-update.py
```

## Late 2025 check of the finalists

The same three recipes were scored against current V2 on all 973 available October–December 2025 draws across 13 markets. The verifier confirmed full chart coverage, exact outcome digits, and no duplicate draw keys. The Open blend hit 508 versus 507 for V2. Close before Open hit 487 versus 496, and Close after Open hit 486 versus 497. All three weekly intervals included zero. The strongest 2026 Close gain reversed in this earlier quarter. This is a retrospective check against the current implementation. Earlier V2 model development used historical data, so these results do not establish a prospective error rate. [Late 2025 finalist results](sutta-top5-finalists-2025.json)

The preceding July–September quarter added 1,019 matched draws. The same Open blend gained 33 hits (+3.24 points), the pre-Open Close blend gained 20 (+1.96), and the after-Open update gained 10 (+0.98). Across both 2025 quarters the gains were 34, 11, and −1 hits over 1,992 draws. All three half-year weekly intervals include zero. Both Close candidates gained hits in Q3 and lost hits in Q4. [Expanded 2025 results](sutta-top5-finalists-2025-expansion.json)

The January–June check added 2,024 draws across the same 13 markets. The Open finalist lost six hits, the pre-Open Close blend gained 32, and the after-Open update lost 34. Across all 4,016 draws in 2025, the differences were +28 Open, +43 pre-Open Close and −35 after-Open Close. The full-year weekly intervals all included zero. This older comparison reinforces the pre-Open Close lead, while the after-Open result changes direction across years. [Full-year 2025 results](sutta-top5-finalists-full-2025.json)

## Selecting finalists using prior-week results

Four rules switched between V2 and each finalist using paired wins and losses from earlier completed weeks. The best pooled gains among these rules were 36 Open hits, 86 Close-before-Open hits, and 52 Close-after-Open hits across 4,585 draws. The Open rule with a 16-week window had a weekly interval of +0.09 to +1.55 points, with one lost hit in the extension. The best Close-before-Open route recovered only 86 of the fixed blend's 126 extra hits on this longer replay. The best after-Open route improved on the fixed finalist's 34 extra hits, but lost eight in late 2025 and had a weekly interval of −0.13 to +2.44 points. These best routes were picked after comparing results on the same dates. [Paired selection results](sutta-top5-finalist-routing.json)

## Close blend with the app's market pool

The researched Close blend pools 13 markets, including Supreme Day. The app loads 12 shared histories and fetches either Supreme market's history only when selected. Using the app's shared pool for the Close blend changed at least one Top 5 digit on 1,424 of 4,585 draws. Over the longer comparison it gained 101 hits instead of 126. The app-pool interval ranged from −0.15 to +4.49 points. In 2026 it still gained 125 hits (+3.46 points), while it lost 24 in the late-2025 check. This version retains local history for Supreme Day when predicting that market. Reproducing the original prospective blend would require the additional shared input or a separately frozen protocol for the 12-market version. [Pool parity results](sutta-top5-pool-parity.json)

The TypeScript prototype matched the full ordering of the five Python picks on all 4,585 forecasts with the app's 12-market pool. Applying the app's 28-month history cutoff left all ten ranks identical on every tested draw. The prototype lives in the research directory while the app continues to use V2.

The app-pool and research-pool versions were both registered before Open on December 5. They had identical V2 reference picks on all nine common forecasts. The paired scorer reports a market only once its Close is confirmed in the dated chart. At registration, all nine pairs were pending. The cohorts were captured separately and represent the inputs available at their respective capture times. [App-pool registry](sutta-top5-close-app-pool-forward-2026-12-05.json)

## Calendar days versus completed draws

Exactly seven calendar days earlier was available for 4,424 of the 4,585 forecast events. Where it was missing, the test used the seventh completed draw as a fallback. For Close before Open, the calendar mixture added 99 hits, a 2.16-point gain versus V2. Combining calendar and completed-draw estimates added 119 hits. The original completed-draw blend added 126. Combining both improved Open by 43 hits, within one hit of the existing four-model Open finalist on the same draws. The paired interval still included zero. For Close after Open, neither calendar mixture passed the same earlier-window check. [Calendar offset results](sutta-top5-calendar-offsets.json)

## Sensitivity across six calendar quarters

Across 5,604 draws from July 2025 through December 1, 2026, the Open finalist gained 78 hits (+1.39 percentage points), the Close-before-Open finalist gained 146 (+2.61), and the Close-after-Open finalist gained 44 (+0.79). The pre-Open Close estimate ranged from +2.18 to +3.35 points when omitting one quarter at a time. Its weekly interval adjusted for the three endpoints was +0.22 to +5.05 points. The adjusted weekly intervals for Open and after-Open Close included zero. The adjustment covers three endpoint comparisons. Earlier searches used the same dates, so the intervals describe sensitivity within this replay and do not establish live performance. [Quarter sensitivity results](sutta-top5-finalist-uncertainty.json)

## Selecting the Close blend by forecast margin

In the full 5,604-draw replay, a rule used the Close blend only when the blend's estimated advantage over V2's pick set exceeded its own prior 90-day median. The threshold used earlier forecast scores and never used outcomes. V2 supplied the five picks for all other draws. This rule used the blend on 2,746 draws and gained 133 hits overall (+2.37 points), with a paired weekly interval of +0.86 to +3.89 points. The fixed blend gained 146 hits. The margin rule improved late 2025 from nine lost hits to five gained hits but lost two in late November 2026. The comparison is exploratory and uses periods examined during model selection. [Paired margin results](sutta-top5-margin-results.json)

## Close blend without the target in the shared pool

Removing each target market from its shared offset histogram changed the five-digit sets on 1,384 of 5,604 draws. The rule still used the target's local history to rotate both offsets and estimate its seventh-draw correction. It gained 130 hits versus V2 (+2.32 percentage points), compared with 146 for the full pool. The paired interval for the change versus the full pool was −0.86 to +0.29 points. In the second half of 2025 the held-out pool gained nine hits over V2, with an interval that included zero. The 2026 lift survives the removal of the target from the shared component, and the exercise leaves the existing live registries intact. [Held-out pool replay](sutta-top5-held-out-market.json)

## Controlling for digit frequencies

The offset control subtracted the expected offset histogram under independent reference and outcome digits with the same observed marginal frequencies. Ranked on its own, the resulting signal gained 88 Close-before-Open hits on 5,604 draws (+1.57 points, weekly interval −0.20 to +3.44). A local frequency rule alone gained eight hits. The residual alone lost 13 Open hits and 36 Close-after-Open hits. Adding residuals to the V2 rank scores gained only three, three, and six hits on the corresponding routes. The tested controls do not replace the frozen live challengers. [Offset control results](sutta-top5-offset-controls.json)

## Day and night source pools

Using only the matching app session to estimate Open offsets added 80 hits versus V2 over 5,604 draws, two more than the same four-model blend with joint pooling. Averaging shared and session-based offsets for pre-Open Close added 149 hits versus V2, three more than joint pooling. For Close after Open, the shared-pool update gained 44 hits and the session-only version gained 12. The tested partitions offer little improvement over the recipes already registered for live scoring. The shared configuration reproduced all three existing hit totals. [Session pooling results](sutta-top5-session-pool.json)

## First candidates versus current finalists

Both generations were evaluated against the same V2 picks and outcomes. On the original 2,577 draws, the first and current lifts were +0.70 and +1.86 points for Open, +2.48 and +3.76 for Close before Open, and +0.54 and +2.48 for Close after Open.

On the broader 7,628-draw replay, the current recipes gained 100 Open hits, two Close-before-Open hits, and 24 Close-after-Open hits relative to the first recipes. Their paired weekly intervals were +0.34 to +2.26 points, −1.19 to +1.30 points, and −0.78 to +1.42 points, respectively. These are pointwise intervals on reused historical dates. Close before Open has the strongest lift over V2, but the latest variant adds little over the first candidate on this broader window. [Matched generation results](sutta-top5-generations.json)

## Rechecking the weekly context model with more history

Using the 7,628-draw replay gave the weekly model training outcomes back to January 2025. On the original 2,577-draw test the selection procedure retained V2 for Open and after-Open Close. The selected pre-Open Close context variant gained 71 hits (+2.76 percentage points) with a weekly interval of −0.19 to +5.63 points. It tied in late November and lost four hits in the 49-draw extension. The simpler pre-Open offset blend gained 97 hits on those same 2,577 draws. [Expanded weekly fitting results](sutta-top5-context-expanded.json)

## Training on the fifth-pick cutoff

A weekly ranker compared the actual digit with three V2 digits on the opposite side of the five-pick cutoff. It fit those comparisons on completed prior weeks, with a V2 score anchor and a feature indicating membership in the frozen finalist's five picks. The test retained V2 during the initial 240-draw warmup. On 7,628 draws, the fitted rankings lost 98 Open hits and 155 after-Open Close hits relative to V2. Before Open, the fitted Close ranking gained 105 hits compared with 178 for the frozen offset blend. Focusing the training objective on the Top 5 boundary did not improve on the fixed finalists. [Cutoff-trained replay](sutta-top5-cutoff-fit.json)

## Structural panel probabilities summed by Sutta

The structural replay sums probability across every legal panel that maps to a digit. It uses prior panel history only, plus the confirmed Open panel for that endpoint. Forecasts retain V2 during the 241-draw local warmup. On 7,579 matched draws, the equal blend of the independent-digit panel model and V2 gained 107 pre-Open Close hits (+1.41 points), including 95 in 2025 and 12 in 2026. Adding one quarter of that structural rank to the offset finalist gained 151 hits, versus 177 for the fixed offset finalist on these same draws. The best tested Open structural blend gained 16 hits. Every structural after-Open Close variant lost hits. These results use the chart CSV through November 26 and omit the separate 49-draw extension. [Structural Sutta replay](sutta-top5-structural.json)

## Weekly weighting of the structural and offset Close models

This replay assigns weights to V2, the offset finalist, and the structural digit blend using only results from completed prior weeks. On 7,579 draws, keeping accumulated rewards gained 171 pre-Open Close hits over V2 (+2.26 points), compared with 177 (+2.34) for the fixed offset model. The weighted model gained 82 hits in 2025 and 89 in 2026. The offset model gained 43 and 134, and the structural blend gained 95 and 12. Discounting older rewards gained 104 hits overall. The accumulated-reward policy improved the 2025 replay but fell short of the fixed model across both years. The comparison uses the same historical outcomes already reviewed for the underlying models. [Weekly expert mix results](sutta-top5-close-expert-mix.json)

## Sensitivity to a missing shared chart

Across 7,628 draws the full 12-market app-pool offset blend gained 120 pre-Open Close hits over V2 (+1.57 points). Removing one shared feed at a time left each target's own chart in place. The gains ranged from 97 to 160 hits, while the five-digit sets changed on 1,651 to 2,949 draws, depending on the omitted feed. The full-pool weekly interval included zero. These are retrospective outage simulations. They give no basis for picking a smaller pool after seeing the scores or weakening the live registration requirements. [Missing-feed results](sutta-top5-close-feed-sensitivity.json)

## Reproduction

The December 6 pre-Open cohort captured Sridevi, Madhur Day, and Supreme Day from one shared chart snapshot on December 5. Each selected market had both December 5 panels. Supreme Night was excluded because its December 5 draw was still incomplete. The shared pool used the chart history visible at capture, including only completed draws in each source market. The original, Open blend, research Close blend, and app-pool Close blend registries preserve the same V2 picks for each matched forecast.

The December 7 batch uses one December 6 capture across ten markets. The latest row must be complete. A missing day after that row qualifies as a routine closure only if the prior 84 days contain at least 30 draws and no draw on that weekday, matching the app's calendar rule. A partial row or an expected missing draw excludes the market.

```powershell
python scripts/register-sutta-top5-cohorts.py 2026-12-06 2026-12-05 backtest_reports/2026-12-04
python scripts/score-sutta-top5-preopen-cohorts.py backtest_reports/2026-12-04 --date 2026-12-06
```

Score each draw date's registries from one chart capture to avoid comparing cohorts against different source states. When both after-Open versions are registered, the scorer pairs them only if the market, date, declared Open panel and V2 five-digit set agree. Set `--save-snapshot` to archive that exact input. Use `--snapshot` to repeat the comparison later without fetching again.

```powershell
python scripts/score-sutta-top5-preopen-cohorts.py backtest_reports/2026-12-04 --date 2026-12-05 --save-snapshot "$env:TEMP/sutta-dec05-outcomes.json"
```

Repeat `--date` to score multiple registered dates from the same chart capture. The scorer requires matching challenger protocols before aggregating hit totals and reports pending draws separately.

```powershell
$chart = "backtest_reports/2026-11-29/weekday-panel-source.csv.gz"
$extension = "backtest_reports/2026-12-02/market-sync-source.json.gz"
node scripts/replay-sutta-top5.cjs $chart 2026-04-01 2026-11-26 > "$env:TEMP/sutta-top5-main.jsonl"
node scripts/replay-sutta-top5.cjs $extension 2026-11-27 2026-12-01 > "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/evaluate-sutta-top5.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/evaluate-sutta-top5.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl" --refinement
python scripts/study-sutta-top5-context.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/study-sutta-top5-transfer.py $chart backtest_reports/2026-12-04/sutta-top5-transfer-source.json.gz "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-context.py
python scripts/study-sutta-top5-cross-market.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-cross-market.py
python scripts/study-sutta-top5-boundary.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-boundary.py
python scripts/study-sutta-top5-open-panel.py --charts $chart --replays "$env:TEMP/sutta-top5-main.jsonl"
python scripts/test-study-sutta-top5-open-panel.py
python scripts/study-sutta-top5-panel-mixture.py $chart "$env:TEMP/sutta-top5-main.jsonl"
python scripts/test-study-sutta-top5-panel-mixture.py
node scripts/replay-sutta-top5.cjs $chart 2026-10-01 2026-11-26 --open-digit > "$env:TEMP/sutta-top5-open-digit.jsonl"
python scripts/score-sutta-top5-open-digit.py "$env:TEMP/sutta-top5-open-digit.jsonl"
python scripts/study-sutta-top5-market-robustness.py $chart "$env:TEMP/sutta-top5-main.jsonl"
node scripts/replay-sutta-top5.cjs $chart 2026-01-01 2026-03-31 "Sridevi Night" Kalyan "Rajdhani Day" "Time Bazar" > "$env:TEMP/sutta-top5-earlier-markets.jsonl"
python scripts/study-sutta-top5-market-robustness.py $chart "$env:TEMP/sutta-top5-earlier-markets.jsonl" --early-check
python scripts/test-study-sutta-top5-market-robustness.py
python scripts/study-sutta-top5-draw-lags.py $chart "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/study-sutta-top5-draw-lags.py $chart "$env:TEMP/sutta-top5-earlier-markets.jsonl" --earlier-check
python scripts/test-study-sutta-top5-draw-lags.py
node scripts/replay-sutta-top5.cjs $chart 2026-01-01 2026-03-31 > "$env:TEMP/sutta-top5-earlier-all.jsonl"
python scripts/verify-sutta-top5-earlier.py $chart "$env:TEMP/sutta-top5-earlier-all.jsonl"
python scripts/study-sutta-top5-close-combination.py $chart "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-close-combination.py
python scripts/study-sutta-top5-open-combination.py $chart "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-open-combination.py
python scripts/forward-sutta-open-blend.py score "$report/sutta-top5-open-blend-forward-2026-12-05.json"
python scripts/test-forward-sutta-open-blend.py
python scripts/study-sutta-top5-close-update.py $chart "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-close-update.py
node scripts/replay-sutta-top5.cjs $chart 2025-10-01 2025-12-31 > "$env:TEMP/sutta-top5-q425.jsonl"
python scripts/verify-sutta-top5-finalists-2025.py $chart "$env:TEMP/sutta-top5-q425.jsonl"
node scripts/replay-sutta-top5.cjs $chart 2025-07-01 2025-09-30 > "$env:TEMP/sutta-top5-q325.jsonl"
python scripts/verify-sutta-top5-finalists-2025.py $chart "$env:TEMP/sutta-top5-q325.jsonl" --start 2025-07-01 --end 2025-09-30
python scripts/verify-sutta-top5-finalists-2025.py $chart "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" --start 2025-07-01 --end 2025-12-31
node scripts/replay-sutta-top5.cjs $chart 2025-01-01 2025-06-30 > "$env:TEMP/sutta-top5-h125.jsonl"
python scripts/verify-sutta-top5-finalists-2025.py $chart "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" --start 2025-01-01 --end 2025-12-31
python scripts/test-verify-sutta-top5-finalists-2025.py
python scripts/verify-sutta-top5-generations.py $chart "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/study-sutta-top5-context.py $chart "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
node scripts/replay-sutta-top5.cjs "$report/panel-top40-dec05-chart.json.gz" 2026-12-02 2026-12-04 > "$env:TEMP/sutta-top5-december-finalists.jsonl"
python scripts/verify-sutta-top5-december-finalists.py "$report/panel-top40-dec05-chart.json.gz" "$env:TEMP/sutta-top5-december-finalists.jsonl"
python scripts/study-sutta-top5-finalist-routing.py $chart "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-finalist-routing.py
node -e "require('./research/dp_panel_v3/ts-loader.cjs'); console.log(JSON.stringify(require('./src/lib/analysis-markets.ts').POOLED_ANALYSIS_MARKETS))" > "$env:TEMP/sutta-top5-app-pool.json"
python scripts/study-sutta-top5-pool-parity.py $chart "$env:TEMP/sutta-top5-app-pool.json" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-pool-parity.py
python scripts/study-sutta-top5-pool-parity.py --missing-feed $chart "$env:TEMP/sutta-top5-app-pool.json" "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/verify-sutta-close-offsets-ts.py $chart "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
node scripts/forward-sutta-close-app-pool.cjs score "$report/sutta-top5-close-app-pool-forward-2026-12-05.json" "$report/sutta-top5-close-blend-forward-2026-12-05.json"
node --test scripts/test-forward-sutta-close-app-pool.cjs
python scripts/study-sutta-top5-calendar-offsets.py $chart "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-calendar-offsets.py
python scripts/study-sutta-top5-uncertainty.py $chart "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-uncertainty.py
python scripts/study-sutta-top5-cutoff-fit.py $chart "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-cutoff-fit.py
python scripts/study-sutta-top5-structural.py $chart "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl"
python scripts/test-study-sutta-top5-structural.py
python scripts/study-sutta-top5-close-expert-mix.py $chart "$env:TEMP/sutta-top5-h125.jsonl" "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl"
python scripts/test-study-sutta-top5-close-expert-mix.py
python scripts/study-sutta-top5-margin.py $chart "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-margin.py
python scripts/study-sutta-top5-held-out-market.py $chart "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/study-sutta-top5-offset-controls.py $chart "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-offset-controls.py
python scripts/study-sutta-top5-session-pool.py $chart "$env:TEMP/sutta-top5-q325.jsonl" "$env:TEMP/sutta-top5-q425.jsonl" "$env:TEMP/sutta-top5-earlier-all.jsonl" "$env:TEMP/sutta-top5-main.jsonl" "$env:TEMP/sutta-top5-extension.jsonl"
python scripts/test-study-sutta-top5-session-pool.py
python scripts/test-evaluate-sutta-top5.py
node scripts/verify-analysis-versions.cjs
npm run verify:sutta-ranking
```

Use PowerShell 7 for UTF-8 redirected output. Supply market names after the end date to split the replay into independent processes. Pass the resulting files together to the evaluator. The extension uses the recent December snapshot for the production baseline and the original November chart as the common feature source for the added experts, ending November 26.

The context and transfer commands use NumPy and SciPy. The recorded run used NumPy 2.4.5 and SciPy 1.17.1.
