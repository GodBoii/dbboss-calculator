# How much history helps before Open?

**Keep 1.0.82 unchanged.** Two years of weekday and market rates won the predeclared selection for both sides. That simple predictor reduced error against both controls in 2025 and again in 2026, but uncertainty against production includes zero. The strongest follow-up estimates used three years for Open and two years plus market-group activity for Close. Treat them as candidates for new data.

## What was tested

The [plan](LONG_PLAN.md) preceded scoring. [Source code](replay.cjs) joins the two production replay snapshots to [older charts](../dp_only_v1/REPORT.md) for the same 14 markets. The older Supreme Night series disagreed on 15 overlapping dates and was excluded. The newer Supreme Night chart remains. All other extended markets agreed on shared dates. Retrospective data can include corrections. No historical operator positions, liabilities or publication timestamps were available.

The archive has 27,417 complete market-days from May 2013 through December 17, 2026. The TypeScript replay starts in 2020 and returned 22,196 market-days after requiring 180 earlier completed draws. Both probabilities are calculated before either result. The current date is withheld for all markets. A triple excludes only its own side. The model estimates DP conditional on SP or DP, separate from choosing an exact panel.

Production is the shipping V2 code at 0994996, including its 28-month maximum and fixed fitted parameters. Some coefficients were trained later than early replay dates. The experimental control refits the Sunday and prior peer model each month on all earlier replay rows, averaging seven weekly anchors. The original experiment was for Close. Open uses the identical algorithm as an extension. These are model reconstructions, without live loader gates or claims of prospective issuance.

### Main comparison

The first two years supply training examples. Candidate selection used 2022–24 (10,848 Open and 10,842 Close). The 2025 and 2026 replays cover 8,521 Open outcomes including 2,277 DPs, and 8,520 Close outcomes including 1,982 DPs. Lower Brier and log loss mean smaller probability errors. Higher average precision (AP) means better ranking across thresholds.

| Period | Production | Experimental | Selected two years | Two-year gain vs production, 97.5% interval |
|---|---:|---:|---:|---:|
| 2025 Open | 0.193011 | 0.192964 | 0.192855 | +0.000156 [−0.000181, +0.000526] |
| 2026 Open | 0.196979 | 0.197138 | 0.196800 | +0.000180 [−0.000185, +0.000558] |
| 2025 Close | 0.175530 | 0.175912 | 0.175342 | +0.000189 [−0.000359, +0.000747] |
| 2026 Close | 0.179261 | 0.179263 | 0.178934 | +0.000327 [−0.000215, +0.000937] |

The selected model improved log loss on all four comparisons. Close AP in 2025 fell to 25.95% versus production's 25.99%, and in 2026 it reached 26.97% versus the experimental 27.21%. Neither side cleared the [decision criteria](LONG_PLAN.md). Intervals use 20,000 paired circular four-week block resamples. The comparison reuses previously studied dates.

### History length on identical 2025–26 targets

The input-rate models use only draws inside each window. Pooling starts with 100 pseudo-observations at 25%, then shrinks the weekday rate toward that pool with strength 120. Add half the difference between a market rate shrunk with strength 250 and the pooled rate. The same-month columns restrict every input to the matching calendar month in previous years, excluding the current month entirely. The fit columns change the experimental model's training window instead. Each window uses up to the indicated years when dates are scarce.

| Years | Trailing Open | Trailing Close | Same month Open | Same month Close | Peer fit Open | Peer fit Close |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 0.194927 | 0.177165 | 0.196119 | 0.178534 | 0.194983 | 0.177340 |
| 2 | 0.194790 | 0.177104 | 0.195984 | 0.178183 | 0.194959 | 0.177339 |
| 3 | 0.194710 | 0.177279 | 0.195776 | 0.178436 | 0.194972 | 0.177451 |
| 4 | 0.194773 | 0.177443 | 0.195857 | 0.178443 | 0.194932 | 0.177547 |
| 5 | 0.194942 | 0.177609 | 0.195846 | 0.178489 | 0.194959 | 0.177567 |
| 6 | 0.195057 | 0.177684 | 0.195938 | 0.178520 | 0.195007 | 0.177556 |
| All available | 0.195187 | 0.177755 | 0.195966 | 0.178500 | 0.195012 | 0.177556 |
| Production reference | 0.194958 | 0.177360 | | | | |

For the strict comparison, require the market archive to start within seven days of or before each window's start, at least 180 usable observations per requested year on average, and at least 10 per requested same month on average. This checks span and sample size, not completeness of every operating day. Only 2,071 outcomes per side qualified across all windows, from Kalyan Night, Madhur Day, Madhur Night and Rajdhani Day. Production achieved 0.199360 Open and 0.173783 Close. Two years scored 0.199752 and 0.174024, and six years scored 0.199870 and 0.174410. Production beat every trailing horizon there. In contrast, on the larger subset with two years of support alone the two-year model beat production on both sides (0.193595 vs 0.193708 Open and 0.177415 vs 0.177674 Close).

### December only

| Test | Production | Prior Decembers only, all | Prior Decembers only, two | Trailing two years |
|---|---:|---:|---:|---:|
| Decembers 2022–26 Open, 1,583 | 0.191272 | 0.192801 | 0.192893 | 0.190998 |
| Decembers 2022–26 Close, 1,584 | 0.185969 | 0.185801 | 0.185620 | 0.185517 |
| December 1–17, 2026 Open, 213 | 0.171519 | 0.170587 | 0.171429 | 0.171821 |
| December 1–17, 2026 Close, 214 | 0.163679 | 0.167097 | 0.165773 | 0.165882 |

Using all prior Decembers beat production on Open in two of five Decembers and on Close in three of five. Both 2025 and 2026 Close lost. A single partial December would give a misleading impression of which side benefits.

## Exhaustion and rotation

**Exact repeat avoidance.** For each 2025–26 outcome, check whether its exact panel appeared in the last 30 same-market, same-side draws versus draws 61–90 back. This is a diagnostic after the result, never a prediction input.

| Outcome | Last 30 | Draws 61–90 | Difference, percentage points (97.5% interval) |
|---|---:|---:|---:|
| Open DP | 168/2,277 | 194/2,277 | −1.14 [−2.79, +0.43] |
| Close DP | 115/1,982 | 150/1,982 | −1.77 [−3.48, −0.15] |
| Open SP | 974/6,244 | 1,061/6,244 | −1.39 [−2.51, −0.24] |
| Close SP | 1,002/6,538 | 1,137/6,538 | −2.06 [−3.43, −0.72] |

Recent exact repeats were less frequent for both types. The effect alone does not reliably tell SP from DP. Halving weight for already seen panels in a two-year rate approximation gave 0.194776 Open and 0.177331 Close. The latter was worse than using the rate alone. No operator intent can be inferred.

**Predictive features.** Exhaustion uses occupancy, digit concentration, repeated-digit diversity, DP shares over 7/30/90 draws, last type, gap, last-panel count, recent recurrence and digit overlap. Rotation compares the market with other day or night markets and the opposite group over 1/3/7/28/84 calendar days. Separate directed associations learn whether one market's errors lead another's by one or seven days. Missing residuals contribute zero. Each update happens only after forecasting the date.

| 2025–26 Brier | Open | Close |
|---|---:|---:|
| Production | 0.194958 | 0.177360 |
| Extended experimental | 0.195012 | 0.177556 |
| Production plus exhaustion and Sunday | 0.195062 | 0.177595 |
| Production plus rotation and Sunday | 0.195160 | 0.177479 |
| Production plus exhaustion, rotation, season and Sunday | 0.195091 | 0.177393 |
| Two-year rates | 0.194790 | 0.177104 |
| Two years plus exhaustion | 0.194811 | 0.177103 |
| Two years plus streak, gap and recurrence features | 0.194806 | 0.177054 |
| Two years plus day/night market groups | 0.194853 | 0.176995 |
| Two years plus directed lead and lag | 0.194817 | 0.177106 |
| Two years plus full rotation | 0.194870 | 0.177008 |
| Two years plus shallow tree interactions | 0.194834 | 0.177039 |

The two-year additions are exploratory, motivated by the first comparison. The day/night result provides a better lead for Close than the directed links. Open benefits more from the simpler three-year estimate. No primary model issued a DP-favored call above 50% in the matched period.

### Ranking and uncertainty

Three-year Open AP increased from 29.27% to 30.20%, with 964 versus 947 daily top-five hits out of 3,435. Two-year Close with market groups increased AP from 26.05% to 26.79% and top-five hits from 762.04 to 793 of 3,430. A different Close model using streaks, gaps and recurrence scored 809 hits. These are rankings of markets for DP occurrence, separate from ranking exact panels. Daily ties split credit, and the participating markets are known retrospectively.

Exploratory 97.5% intervals for Brier gain versus production were [−0.000012, +0.000519] for three-year Open and [−0.000038, +0.000797] for two-year Close with market groups. Both intervals against the extended experimental model were positive. These intervals do not adjust for trying many approaches. The two-year model improved seven of 14 markets on Open and nine on Close. Market-level effects differ substantially.

### Original experimental dates, May 1–December 17, 2026

| Model | Open (2,736) | Close (2,735) |
|---|---:|---:|
| Original production replay | 0.193762 | 0.179349 |
| Original peer model, extended to Open | 0.193898 | 0.179080 |
| Production given expanded archive | 0.193733 | 0.179349 |
| Peer model given expanded archive | 0.193679 | 0.179292 |
| Selected two-year rates | 0.193532 | 0.178968 |
| Three-year rates | 0.193367 | 0.179033 |
| Two years plus day/night groups | 0.193510 | 0.178855 |

The older archive fills missing history within the production limit and changes 2,565 original Open probabilities, with no Close change. Retraining the peer method on all earlier examples hurt Close relative to the original shorter run. Archive expansion and longer training are different interventions.

## Verification and next test

Keep the two-year model as the common reference challenger. Freeze three-year Open and two-year Close with market groups for a prospective comparison with production and the original peer approach. Record all inputs before Open, including unavailable charts. Do not choose a different model per market from these scores.

The [main results](long_results.json), [diagnostics](long_diagnostics.json) and [original-window check](short_compare.json) include unrounded scores. The earlier Close experiment reproduced byte for byte. Reversing shard order reproduced all original main metrics. Ten tests passed, including current and future perturbations, December isolation and scorer parity.

Use the environment in [REPORT.md](REPORT.md) and run from the repository root. For faster replay, pass a zero-based index and shard count after --long and supply every shard path to Python in place of the long ledger.

```powershell
$historyFile = Join-Path $env:TEMP 'dp-history.csv'
$longFile = Join-Path $env:TEMP 'dp-long.jsonl'
$shortFile = Join-Path $env:TEMP 'dp-short.jsonl'
node research/dp_preopen/replay.cjs --history | Set-Content -Encoding utf8 $historyFile
node research/dp_preopen/replay.cjs --long | Set-Content -Encoding utf8 $longFile
node research/dp_preopen/replay.cjs | Set-Content -Encoding utf8 $shortFile
python research/dp_preopen/long_score.py $historyFile $longFile
python research/dp_preopen/long_diagnostics.py $historyFile $longFile
python research/dp_preopen/short_compare.py $historyFile $longFile --short $shortFile
python -m unittest discover -s research/dp_preopen
```
