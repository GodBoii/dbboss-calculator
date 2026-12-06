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

## December 5 follow-up

The [first live registry](../backtest_reports/2026-12-04/panel-top40-forward-2026-12-05-pre.json) was committed and pushed shortly after midnight IST on December 5, before the earliest Open cutoff. It freezes Open and before-Open Close for nine markets, including Supreme Night, together with their exact previous Top 60 lists. The dated result board was stale at capture. The early pre-Open registration records its evidence source and requires a chart without a target-day row. This fallback is available only before 06:00 IST. After-Open registration still requires the chart and board to agree on the Open panel and the Close result to remain pending. All 18 registered forecasts were pending at the first scoring run.

The [December 5 chart capture](../backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz) supports a separate replay of 35 completed December 2–4 draws across 12 markets. The chart versions disagree on a historical Madhur Night row. This replay uses the December 5 capture as a single source instead of merging those histories. Each target still uses earlier dates only. These outcomes were already published when the experiment ran.

| Forecast | Top 40 | Old mixed Top 60 | Top 40 wins / losses | Old fitted Top 60 comparison |
| --- | ---: | ---: | ---: | --- |
| Open | 9/35 | 9/35 | 0 / 0 | Unavailable |
| Close before Open | 10/35 | 10/35 | 4 / 4 | 9/22 vs 10/22 |
| Close after full Open | 15/35 | 16/35 | 0 / 1 | 11/22 vs 13/22 |

Using the existing 40-panel list as the control, I compared a rank blend and three rolling allocation rules. Each allocation uses only earlier dates and compares unrestricted rankings with different SP and DP budgets. No candidate improved selection while holding development accuracy on either requested channel. The fixed multi-expert rank blend added three Open hits and one post-Open hit on the 35 new chart outcomes, but lost two and one respectively on the 673 selection draws. The simpler frozen post-Open blend lost 32 selection hits and two on December 2–4. Production keeps the current lists while the live registry tests the alternatives. [Candidate counts by period](../backtest_reports/2026-12-04/panel-top40-followup-results.json)

```powershell
node scripts/forward-panel-top40.cjs register pre YYYY-MM-DD registry-pre.json
node scripts/forward-panel-top40.cjs register known YYYY-MM-DD registry-known.json
node scripts/forward-panel-top40.cjs score registry-pre.json registry-known.json
node --test scripts/test-forward-panel-top40.cjs scripts/test-sutta-top5-live-input.cjs
node scripts/replay-panel-top40.cjs 2026-12-02 2026-12-04 0 1 backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz > fresh.jsonl
node scripts/study-panel-top40-forward.cjs replay.jsonl fresh.jsonl
```

For staggered Close windows, pass previously saved registries after the new output path to record only newly eligible forecasts. Push each batch before its earliest cutoff. The scorer accepts all batches together and rejects duplicate market-date-channel rows.

### Smaller changes at the cutoff

I tested 18 rules that replace at most 4, 8 or 12 of the last picks, depending on agreement among alternate rankings. Half preserved the exact SP, DP and triple counts. No rule qualified for Open or after-Open Close. I also tested 24 relationship adjustments per channel. These compare observed digit overlap, Sutta offsets and panel-kind transitions against the frequency expected from independent pairings of the same historical panels. The Open model used the last completed Open. The after-Open model used only the declared Open as today's input. All transition counts came from earlier dates. No Open variant qualified. After Open, the selected adjusted ranking gained five hits on selection, lost two in the final audit and tied on the December extension. The copy lists retain the current ranking. [Cutoff swap results](../backtest_reports/2026-12-04/panel-top40-cutoff-results.json) · [Transition results](../backtest_reports/2026-12-04/panel-top40-transition-results.json)

```powershell
node scripts/study-panel-top40-cutoff.cjs replay.jsonl fresh.jsonl
node --test scripts/test-panel-top40-cutoff.cjs
python research/v2_weekday_1000/top40_transition.py transition.json backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz replay.jsonl fresh.jsonl
```

### Learned cutoff ranking

A regularized conditional ranker fit on July–August draws where the actual panel was among the eligible replacements. The experiment compared keeping the first 24, 28, 32 or 36 existing picks. The model used ranks from the frequency and V2 experts. After Open it also used the observed Open panel and the ranked Close lists before and after its declaration. The learning features excluded the outcome being predicted. September–October selected each model and configuration. Later dates never changed the fits or selection.

| Forecast | September–October | November–December 1 | December 2–4 |
| --- | ---: | ---: | ---: |
| Open, keep the first 32 | 179→182 / 673 | 57→56 / 252 | 9→9 / 35 |
| Close after Open, keep the first 36 | 206→212 / 673 | 66→68 / 252 | 15→14 / 35 |

The selected post-Open rule was the strongest of these candidates across the selection and audit blocks, but the last 35 draws provide no confirmation. The research file preserves the fitted coefficients for every variant. The December 5 live batch was already frozen before this study. Its forecasts and the production copies were left as recorded. [Trained cutoff results](../backtest_reports/2026-12-04/panel-top40-learned-cutoff-results.json)

At 00:16 IST on December 5, a [separate prospective registry](../backtest_reports/2026-12-04/panel-top40-learned-forward-2026-12-05-pre.json) added the frozen Open challenger for the same nine markets. It swapped one panel in four Open lists. All recorded production Top 40 lists matched the first registry. The newer Main Bazar chart changed nine of the 18 legacy Top 60 lists, so score this registry separately from the original budget comparison. Use later after-Open registrations to compare the frozen Close challenger against the production Top 40. The forward scorer checks the coefficient file's digest and pairs each challenger only with the controls from its own registration. The JavaScript collector matched every Python panel and its order on 70 December replays, and the extracted expert rankings matched all 105 original forecast lists.

```powershell
python research/v2_weekday_1000/top40_learned_cutoff.py learned-cutoff.json replay.jsonl fresh.jsonl
python research/v2_weekday_1000/test_top40_learned_cutoff.py
python research/v2_weekday_1000/verify_top40_learned_parity.py backtest_reports/2026-12-04/panel-top40-learned-cutoff-results.json fresh.jsonl
node scripts/forward-panel-top40.cjs score backtest_reports/2026-12-04/panel-top40-learned-forward-2026-12-05-pre.json
```

The one-day watcher checks the December 5 Close windows and creates a batch only while the board and chart agree on a verified Open with Close pending. Each successful batch freezes the production 40, legacy 60, and learned 40. It waits for overnight chart propagation, then scores both pre-Open registries separately. The score lists unregistered markets, pending outcomes, Open corrections, and any live batches whose remote publication could not be confirmed in the running process.

```powershell
$panelReport = 'backtest_reports/2026-12-04'
node scripts/watch-panel-top40.cjs 2026-12-05 $panelReport "$panelReport/panel-top40-forward-2026-12-05-pre.json" "$panelReport/panel-top40-learned-forward-2026-12-05-pre.json" --publish
node --test scripts/test-watch-panel-top40.cjs
```

### Coverage left outside the current 40

On the 252-draw audit, the union of the existing Open rankers contained the actual panel 135 times, compared with 57 for production Top 40. The after-Open union contained it 168 times, compared with 66 for production. The unions averaged 97 and 110 panels. These are coverage bounds for the larger sets. They do not imply a way to identify the winning panel inside a 40-pick list.

I tested 24 fixed-budget rules per forecast using earlier panel outcomes to calibrate expert votes by production rank band and panel type. Rules used completed earlier dates only. No Open rule passed both development and selection. The selected post-Open rule gained three hits in selection, lost one on the later 252-draw audit, and lost two on the 35-draw extension. The combined rankers provide some useful candidates outside the current list, but vote calibration alone did not reliably identify which candidates to keep. [Coverage and paired calibration results](../backtest_reports/2026-12-04/panel-top40-coverage-results.json)

```powershell
python research/v2_weekday_1000/top40_coverage.py coverage.json replay.jsonl fresh.jsonl
python research/v2_weekday_1000/test_top40_coverage.py
```

### Sutta mix at the same panel budget

The production Top 40 already averaged 9.91 distinct Sutta digits for Open and 9.48 after Open, out of 10. On the 252-draw audit, it omitted the actual Sutta digit once for Open and ten times after Open. Other exact-panel misses had the actual Sutta represented somewhere in the list. This suggests that adding digit coverage alone has limited room to help, especially for Open.

Across 36 rules per forecast, I tested penalties for repeatedly choosing the same Sutta and optional boosts based on earlier local and pooled Sutta frequencies. The experiments protected between 10 and 36 production panels and picked exactly 40 distinct panels in every case. No Open or post-Open Close rule passed both development and selection. [Sutta mix results](../backtest_reports/2026-12-04/panel-top40-sutta-mix-results.json)

```powershell
python research/v2_weekday_1000/top40_sutta_mix.py sutta-mix.json replay.jsonl fresh.jsonl
python research/v2_weekday_1000/test_top40_sutta_mix.py
```

### Replacing panels within their Sutta groups

I tested 32 rules per forecast that keep each slot's Sutta digit, with an option to also preserve its SP, DP or triple type. The selected Open rule protects the first 32 picks and adjusts the last eight using same-weekday exact-panel counts, backed by earlier market and pooled frequencies. It gained 6/688 in development, 8/673 in selection, 1/252 in the later audit and 1/35 on December 2–4. The selected post-Open Close rule gained 7/673 in selection, lost 2/252 on the later audit and tied on December 2–4. The Open rule advances as `weekdaySutta40` in prospective registries alongside the production list. The Close results do not support a production change. [Paired within-Sutta results](../backtest_reports/2026-12-04/panel-top40-within-sutta-results.json)

```powershell
python research/v2_weekday_1000/top40_within_sutta.py within-sutta.json backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz replay.jsonl fresh.jsonl
python research/v2_weekday_1000/test_top40_within_sutta.py
```

### Post-Open weekday split

On Monday–Thursday, the fitted post-Open Top 40 lost seven paired hits in selection and tied both later blocks on fitted-eligible draws. Keeping the pre-Open ranking after Open gained four hits in the Monday–Thursday audit, then lost three on the extension. On Friday–Sunday, replacing two extra SP slots with DP produced gains of 0, 2, 0 and 1 across the four blocks (233, 233, 74 and 11 draws). The weekend result represents three extra hits across 551 draws and is too small to establish a reliable improvement. These comparisons keep the existing production Top 40 as the control within each segment. [Paired weekday split](../backtest_reports/2026-12-04/panel-top40-weekday-split-results.json)

```powershell
node scripts/study-panel-top40-weekday.cjs replay.jsonl fresh.jsonl
node --test scripts/test-panel-top40-weekday.cjs
```

### Uncertainty on the two prospective challengers

Across the 287 replay draws from November 1 through December 4, the weekday Open challenger gained two hits and the learned post-Open Close challenger gained one. Resampling the six calendar weeks gave descriptive 95% paired ranges of 0.00 to +2.03 percentage points for Open and −1.19 to +2.00 for post-Open Close. Omitting any single week left Open between +0.38 and +0.94 points and post-Open Close between 0.00 and +0.87. These later replay blocks still contain reused data. They give a measure of the size and stability of the observed gains while the live cohort is pending. [Paired uncertainty results](../backtest_reports/2026-12-04/panel-top40-paired-uncertainty.json)

```powershell
python research/v2_weekday_1000/top40_paired_uncertainty.py paired.json backtest_reports/2026-12-04 replay.jsonl fresh.jsonl
```

### Matching the old Top 60 at 40 picks

V2 now offers the Top 40 copy and three separate copies of the original mixed 60. The Top 10 is followed by 30 additional SP panels and 20 additional DP panels. These copies are disjoint. Seven-day Stats scores each specialist copy on outcomes of its own type. Chrome verification exercised all four copy buttons on Open, Close and Jodi Close at mobile and desktop widths.

The copied Open SP and DP lists scored 42/173 and 25/79 on the November–December 1 audit. Close before Open scored 50/195 and 17/57, and Close after Open scored 45/195 and 14/57. I tested 39 rank variants per list, including conditional likelihood fits using July–August outcomes. Two SP rules qualified in selection, gaining two Open hits and one pre-Open Close hit. Each lost one hit in the later audit. Neither DP channel nor either post-Open specialist produced a qualifying rule. The copy workflow uses the existing ranking while the accuracy goal remains open. [Specialist ranking results](../backtest_reports/2026-12-04/panel-specialist-reranking-results.json)

Run `node scripts/forward-panel-top40.cjs score-specialists registry.json` to score the separate copies from a frozen registry. Pass additional nonoverlapping registries to include more phases or draw dates.

### Using one present digit and two absent digits as panel signals

The digit-guidance replay calibrates one-digit appearance and joint two-digit absence against earlier forecasts. It tested them separately and together as soft scoring bonuses for the panel-list tails. The digit controls are computed from the uncapped panel model. This experiment does not compare against the adaptive Open digit picker or claim parity with selective UI overrides.

No one-digit calibration qualified in development and selection. The selected Open two-digit rule gained 28 hits in selection, lost five in the audit, and gained five on the December extension. A soft bonus for its absence prediction gained one audit Open Top 40 hit (58/252 versus 57/252), and the selected post-Open bonus gained five (71/252 versus 66/252) before losing one on the extension. The corresponding Top 60 audit totals were 82 and 80. The Open SP 30 bonus tied on audit and gained two on the extension. The post-Open DP 20 bonus tied on both later blocks. No digit-guided rule has been promoted. [Digit guidance replay](../backtest_reports/2026-12-04/panel-top40-digit-guidance-results.json)

The December 7 forward candidate freezes the Open and post-Open absence adjustments using 1,204 completed forecast rows through December 4. It protects the first 32 Top 40 picks and reranks the last eight. The Open SP challenger protects 26 picks and excludes the first ten unrestricted panels. The live scorer stores the reference and adjusted absence pairs and compares the guided Top 40 against both budgets on paired outcomes. [Frozen absence calibration](../backtest_reports/2026-12-04/panel-top40-digit-guidance-calibration.json)

A separate Open replay joined 360 forecasts to the app's hash-verified adaptive one-digit picks. Eight archived draws were outside the panel ledger. No joined outcomes disagreed. The 60-day pooled digit correction gained three October hits and tied the adaptive picker in November. The 120-day pooled correction gained six in October and lost six in November. Boosting panels with the existing adaptive digit took Top 40 from 57 to 58 hits in October and tied it at 33 in November. The old Top 60 hit 71 and 51. SP gained one hit in each month, while DP lost three in October and gained three in November. These are small replay differences, so the one-digit model and production panel ranks remain unchanged. [Adaptive one-digit comparison](../backtest_reports/2026-12-04/panel-top40-adaptive-open-digit-results.json)

Applying the adaptive digit bonus only when it disagreed with the uncapped panel model's leading digit activated on 33 October and 20 November draws. On the full paired blocks, that rule added two exact Open hits to both Top 40 and SP 30 in each month. DP 20 tied in October and lost one hit in November. The revised Top 40 still trailed the old Top 60 by 12 and 16 hits. This exploratory split points to an Open/SP signal worth checking on unseen draws. It does not support changing DP or using the digit as a hard filter.

A separate Close replay mixed digit estimates before and after the declared Open. It tested using the signal everywhere, when the two phases agreed, and when they disagreed. None of the 45 rules qualified for one-digit presence, two-digit absence, or Top 40. The selected SP rule gained four hits in selection and lost three on audit and two on the December extension. The selected DP rule gained two in selection, lost one on audit, and tied the extension. The existing Close lists remain the controls. [Close digit agreement results](../backtest_reports/2026-12-04/panel-top40-close-digit-agreement-results.json)

A joint digit replay evaluated all 360 coherent combinations of one present digit and two absent digits, then tested soft bonuses for the shortlisted panels. The selected Open bundle tied the combined digit control on both later blocks. The selected post-Open pair gained three absence hits on audit and lost four on the December extension. No Open or post-Open Top 40 or SP 30 rule qualified. A post-Open DP rule gained two hits in selection, tied audit, and gained one on the 11-DP extension. These counts do not establish a ranking improvement. [Joint digit results](../backtest_reports/2026-12-04/panel-top40-joint-digit-bundle-results.json)

A transfer of the existing structural likelihoods to the exact copied lists tested independent digit frequencies, pair relationships, empirical panel frequencies, and digit transitions. The selected Open transition rule gained two audit hits at Top 40 (59/252 versus 57/252, still short of the old Top 60's 82) and three at SP 30 (45/173 versus 42/173). Both tied production on the December extension. No post-Open Top 40 rule passed selection. Post-Open SP and DP finalists lost four and one audit hits, respectively. [Structural transfer results](../backtest_reports/2026-12-04/panel-top40-structure-copy-results.json)

In a market stability check of the replay recipes used for the forward challengers, the Open rank-band rule gained five audit hits across six improving markets, six ties and one losing market. Omitting any single market left a net gain of three to seven hits. The post-Open digit-guided Top 40 gained five audit hits but still lost one on the December extension. The audit SP 30 and DP 20 challengers tied production overall, with gains and losses distributed across markets. The Open rank-band result supports continued forward evaluation while the gap to the old Top 60 remains. [Market stability results](../backtest_reports/2026-12-04/panel-top40-market-stability-results.json)

A follow-up grouped specialist candidates by panel type, rank within type and membership in the current copy. The calibration used only earlier dates and preserved the three disjoint copy groups. The selected post-Open DP rule gained one development hit and four selection hits, then tied production on the audit (14/57) and December extension (1/11). No other Open or Close specialist qualified. [Specialist rank-band results](../backtest_reports/2026-12-04/panel-specialist-rank-band-results.json)

Exact-panel frequency swaps preserved the Top 10 and changed at most eight SP or DP picks. The selected Open SP rule gained ten hits on selection, lost three on the audit (39/173 versus 42/173), and gained one on the December extension. The selected post-Open SP rule gained one audit hit (46/195 versus 45/195) and lost two on the extension. Neither DP rule qualified in development and selection. These reversals leave the copied rankings unchanged. [Specialist frequency results](../backtest_reports/2026-12-04/panel-specialist-frequency-results.json)

An exact-panel calibration test grouped uncapped probabilities by type, rank within type and whether the panel was already in the current 40. Earlier forecasts supplied panel opportunities and hits for each group. The Open variant selected before the audit improved by 7, 4, 5 and 3 hits across the four replay blocks. Its audit score was 62/252 versus 82/252 for the old Top 60, and its 12/35 on the December extension beat the old list's 9/35. The smaller cohort does not establish parity. No post-Open candidate passed development and selection. [Rank-band calibration results](../backtest_reports/2026-12-04/panel-top40-rank-band-results.json)

The prospective Open version locks its rank-band rates from chart outcomes through December 4 for the next cohort. It protects the first 32 panels, reranks the other eight, records a calibration digest and scores the same draws against both frozen production budgets. Exact panel order matches the Python fixtures. Production uses its existing ranking while the candidate is evaluated. [Frozen calibration](../backtest_reports/2026-12-04/panel-top40-open-rank-band-calibration.json)

An April–June 2026 transfer replay used the already-frozen challengers on 1,022 draws outside their July–December panel evaluation. Each replay used chart rows dated before its target, but the production code and challenger recipes were frozen later in the year, so this is retrospective evidence. The Open learned rule scored 262/1,022 against production's 260 and the old Top 60's 337. The weekday Open rule scored 254. After Open, the learned rule scored 261/1,022 against production's 264 and the old Top 60's 322. Neither challenger closed the gap. [Paired earlier-window results](../backtest_reports/2026-12-04/panel-top40-earlier-transfer-results.json)

Refitting the same cutoff recipes using April–June labels tied the current Open Top 40 in all four later blocks. For Close after Open, it lost nine hits to the current Top 40 over the combined later blocks. The previously frozen coefficients, protection counts and benchmarks are recorded alongside the refit. [Earlier-training refit results](../backtest_reports/2026-12-04/panel-top40-earlier-refit-results.json)

The first milestone is at least as many exact hits as the original mixed Top 60 on the same draws, separately for Open and Close after Open. The target after parity is a positive paired gain at the same 40-panel budget. A tie on a small batch is useful to record and provides limited evidence about future parity.

| Forecast | July–October, current 40 / old 60 | November–December 1, current 40 / old 60 | December 2–4, current 40 / old 60 |
| --- | ---: | ---: | ---: |
| Open | 396 / 491 hits on 1,361 draws | 57 / 82 hits on 252 draws | 9 / 9 hits on 35 draws |
| Close after Open | 408 / 495 hits on 1,361 draws | 66 / 80 hits on 252 draws | 15 / 16 hits on 35 draws |

Every hit lost against the mixed Top 60 in these periods was a DP. The current lists are subsets of that reference. Moving some DP back into the 40 exchanges SP coverage for DP coverage. The pooled selection chose the local frequency ranker for Open, but it hit 54/252 in the audit against production's 57 and the old list's 82. For Close after Open, pooled selection chose the current list. Market-specific selection recovered more in the selection block and failed to repeat on either later block. A hindsight union of methods covered more outcomes than the old list, but that union exceeds the 40-panel budget and is only a coverage diagnostic. [Paired budget-gap results](../backtest_reports/2026-12-04/panel-top40-parity-results.json)

The first two completed prospective draws on December 5 tied at 0/2 for Open and 1/2 for pre-Open Close. Seven more outcomes per phase were pending at the time of that check. No post-Open registry was available for those two completed markets.

The first chart-confirmed post-Open outcome was Madhur Day. The registry was pushed before the 14:20 IST cutoff using a board result corroborated by the independently verified chart. The actual Close, `700`, was in the original Top 60 and missed by the production and learned Top 40 lists. With Madhur Day included, the paired totals were 0/3 vs 1/3 for Open, 1/3 vs 2/3 before Open, and 0/1 vs 1/1 after Open. Six forecasts per pre-Open phase remained pending. The interim snapshot preserves the dated chart rows and hashes of the frozen registries. [First chart-confirmed forward checkpoint](../backtest_reports/2026-12-04/panel-top40-forward-2026-12-05-interim-first-close.json)

Milan Day's independent chart and board agreed on Open `130`, which was frozen as the input to its post-Open registry before cutoff. An interim calculation including this corroborated Open puts Open at 0/4 for Top 40 and 1/4 for Top 60. Both budgets and both Open challengers missed `130`. The primary chart had yet to show that Open at this checkpoint, and the Close remains pending. The saved checkpoint preserves the chart-only scores and the extra Open observation. [Milan Day interim Open check](../backtest_reports/2026-12-04/panel-top40-forward-2026-12-05-milan-open-checkpoint.json)

The December 5 evening chart checkpoint scored all six registered day-market Open and pre-Open Close forecasts, plus three post-Open forecasts. Top 40 versus old Top 60 was 0/6 vs 1/6 for Open, 1/6 vs 2/6 before Open, and 1/3 vs 2/3 after Open. Both post-Open challengers tied production at 1/3. Sridevi Night's post-Open batch was pushed before the cutoff and its Close was pending at capture. [Evening forward checkpoint](../backtest_reports/2026-12-04/panel-top40-forward-2026-12-05-evening-checkpoint.json)

I also tested 24 targeted DP recovery rules per forecast. Each rule preserves the first ten panels and exchanges two to twelve SP tail slots for ranked DP candidates. For Open, the strongest rule on the selection block recovered seven DP hits and gave up ten SP hits. For Close after Open, it recovered five and gave up eight. No rule passed both development and selection, and neither channel reached Top 60 parity on the 252-draw audit. [DP recovery results](../backtest_reports/2026-12-04/panel-top40-dp-recovery-results.json)

```powershell
node scripts/study-panel-top40-parity.cjs replay.jsonl fresh.jsonl
node --test scripts/test-panel-top40-parity.cjs
python research/v2_weekday_1000/top40_dp_recovery.py recovery.json replay.jsonl fresh.jsonl
python research/v2_weekday_1000/test_top40_dp_recovery.py
```

### DP allocation based on forecast context

This replay lets recent paired performance choose the SP/DP budget conditional on expert agreement about the proposed DP replacements, the original DP count, the market, or the actual Open type for post-Open Close. Same-day outcomes never train the allocation decision. Across 18 Open and 24 post-Open rules, none beat the production Top 40 in selection while holding its development score. On the 252-draw audit, even the best results after observing the entire block still trailed the old Top 60 by 25 Open hits and 14 post-Open Close hits. [Context allocation results](../backtest_reports/2026-12-04/panel-top40-context-allocation-results.json)

The next experiment ranked exact DP panels by the repeated digit and the single digit separately, combining estimated pair frequencies with the dedicated DP ranking. For post-Open Close it also used earlier results with the same Open Sutta. None of the 24 recipes per channel qualified in development and selection. The highest audit scores across these exploratory variants were 57/252 for Open and 65/252 after Open, against 82/252 and 80/252 for the old Top 60. [Repeated-digit DP results](../backtest_reports/2026-12-04/panel-top40-dp-digits-results.json)

### Allocating the 40 slots using uncapped probabilities

The replay now exports the normalized probabilities for all 220 panels when requested. Display scores cap high values, so a ranking or displayed score loses information about how close two candidates were. I tested recalibrating panel-type probabilities using only prior dates, changing how sharply panels rank within each type, and blending pre-Open and post-Open probabilities for Close. Exact-list parity checks on 35 December replay draws showed that the research export leaves the prior forecasts intact.

The Open rule selected on September–October improved by one hit on that block and tied production in both later blocks. No Close-after-Open rule qualified. The highest exploratory audit scores were 59/252 for Open and 72/252 after Open, against 82/252 and 80/252 for the old Top 60. The post-Open 72-hit rule had lost 27 hits to the current Top 40 in September–October. The audit result alone does not support promotion. [Paired probability results](../backtest_reports/2026-12-04/panel-top40-probability-results.json)

```powershell
node scripts/replay-panel-top40.cjs 2026-07-01 2026-12-01 0 1 --probabilities > replay.jsonl
node scripts/replay-panel-top40.cjs 2026-12-02 2026-12-04 0 1 backtest_reports/2026-12-04/panel-top40-dec05-chart.json.gz --probabilities > fresh.jsonl
python research/v2_weekday_1000/top40_probability_budget.py probabilities.json replay.jsonl fresh.jsonl
python research/v2_weekday_1000/test_top40_probability_budget.py
```

The next ranking fit compared actual panels against candidates near the Top 40 boundary, using the uncapped probabilities together with the source ranks. July–August trained the coefficients and September–October selected the recipe. The selected Open recipe gained two hits in selection, lost two in the later audit, and tied both budgets in the 35-draw extension. No post-Open Close recipe qualified. The best exploratory audit scores were 59/252 for Open and 71/252 after Open, versus 82/252 and 80/252 for Top 60. [Cutoff training results](../backtest_reports/2026-12-04/panel-top40-margin-fit-results.json)

### Correcting recurring exact-panel probability errors

I tested whether specific panels occurred more or less often than the model assigned probability on earlier dates, using pooled counts and a market adjustment. The selected pooled Open rule kept the first 32 picks and gained 4, 1, 1 and 1 hits across development, selection, audit and extension. Its audit result was 58/252 against 82/252 for the old Top 60. No post-Open Close variant passed both development and selection. The strongest individual audit results across the search were 68/252 for Open and 72/252 after Open. Those numbers were selected on the audit itself and describe the search only. [Paired probability residual results](../backtest_reports/2026-12-04/panel-top40-probability-residual-results.json)

### Weighting earlier draws by panel similarity

The similarity replay weighted earlier draws by digit overlap with multiplicity, Sutta, panel type, recency and market. Open used the previous completed Open as its reference. Close used the declared Open. The selected Open rule gained two hits in selection, lost three on the later audit and gained one on the December extension. No post-Open rule passed both development and selection. The best audit totals among the 36 variants per phase were 61/252 for Open and 67/252 after Open, still short of the corresponding Top 60 totals of 82 and 80. [Similarity replay results](../backtest_reports/2026-12-04/panel-top40-similar-opens-results.json)

### How much weight to give the declared Open

I tested 33 ways to blend before-Open and after-Open Close probabilities. The adaptive versions used the observed Open type or how much the forecast changed across the two phases. The adaptive boundaries were fit on July–August. The closest exploratory audit result was 77/252 against the old Top 60's 80/252. It gained 11 over the current 40 on that audit, but lost 27 in development, 21 in selection and two on the December extension. No candidate passed both development and selection, so this result does not qualify the rule for deployment. [Close update strength results](../backtest_reports/2026-12-04/panel-top40-close-update-strength-results.json)
