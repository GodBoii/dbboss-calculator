# Can we identify a DP session and one digit together?

The two-stage model matched a digit on **468 of 8,378 sessions (5.59%)**. That is 468 of 2,123 DPs (22.04%) once a DP is known. A random digit covers 20% of DPs because each DP has two distinct digits. The gain over the previous model was only 12 sessions. The paired weekly 95% interval for that gain runs from −0.23 to +0.54 percentage points. Keep verified alerts off.

## Experimental design

Use [the prior replay's sources and splits](../dp_joint_v1/REPORT.md). Fit on 33,932 sessions through 2025. Evaluate January 1 through December 17, 2026 across 14 markets. The period was previously explored. All comparisons are retrospective, and no intervals correct for trying multiple combinations. Resample whole calendar weeks in pairs 5,000 times. SPs and triples count as misses. All digits in this report refer to actual digits inside the panel.

Run from the repository root with the prior replay's Python dependencies.

```sh
python -B -m research.dp_joint_v2.experiment
python -B -m unittest research.dp_joint_v2.test_experiment
```

## Timing, cross-market links and drift

The base tree uses market, session, weekday, declared Open DP status for Close, the previous same-session outcome type and 7/60-session rates. The three additional inputs are:

- **Cluster** counts earlier results and DPs from other markets, the smoothed share and DPs in the last four.
- **Links** identifies each earlier market and side separately as DP, non-DP or unavailable.
- **Drift** adds pooled rates over the preceding 1, 7, 28 and 90 observed dates.

Cross-market inputs use the project's fitted schedule and a minimum 30-minute lag. Tied releases cannot inform one another. The final sensitivity run requires 60 minutes. The same market's Open is assumed known for Close. Historical publication times and schedule changes are unverified.

| Inputs added | Timing Brier score, lower is better |
|---|---:|
| None | 0.187053 |
| Cluster | 0.186999 |
| Links | 0.187221 |
| Drift | 0.187288 |
| Drift and cluster | 0.187239 |
| Drift and links | 0.187392 |
| Cluster and links | 0.187368 |
| All three | 0.187512 |
| All three, 60 minutes | 0.187241 |

Cluster alone improved Brier by 0.000054. Its change interval [−0.000224, +0.000115] spans zero. All three together worsened Brier [ +0.000147, +0.000781 ]. No timing model exceeded 42.63%.

With at least four earlier outcomes, the next DP rates were 24.00% after zero DPs in the last four, 25.40% after one and 25.99% after two or more. The base model already expected 25.59%, 25.85% and 26.13% respectively. Quarterly DP rates were 25.26%, 26.57%, 24.96% and 24.38% (partial Q4). Adding rolling rates did not improve overall accuracy.

## Digit dependencies

For each candidate panel, count how often each of its two digits appeared as the repeated or single digit in earlier DPs. Separately encode the four possible role matches against the same market's Open DP. Sum the probabilities of all 18 panels containing each digit and choose the highest sum. The repeated and single columns use separate role-specific predictions.

| Extra role inputs | Any digit hits | Repeated | Single | Top 30 panels | Conditional log loss |
|---|---:|---:|---:|---:|---:|
| None | 456 | 228 | 220 | 758 | 4.495650 |
| Earlier markets | 467 | 231 | 218 | 773 | 4.494281 |
| Declared Open | 458 | 229 | 220 | 757 | 4.495720 |
| Both | 468 | 231 | 218 | 769 | 4.494346 |
| Both, 60 minutes | 465 | 235 | 217 | 769 | 4.495167 |

### Joint result

For the cluster timing model and both digit inputs, these are overlapping diagnostics. The thresholds were explored on the same sample.

| Estimated DP probability | Sessions | Actual DP | DP containing forecast digit | Joint rate |
|---|---:|---:|---:|---:|
| All | 8,378 | 2,123 | 468 | 5.59% |
| ≥30% | 878 | 294 | 69 | 7.86% |
| ≥35% | 155 | 63 | 14 | 9.03% |
| ≥40% | 6 | 4 | 2 | 33.33% |

Only six sessions qualified at 40%. At 35%, 141 of 155 sessions failed the combined test. The 60-minute all-input timing and role models matched 12 of 121 at the 35% cutoff. These small subsets cannot establish a reliable threshold.

## V3 comparison

Use the [frozen weights](../dp_panel_v3/model-weights.json) and Python feature implementation from the V3 project, after its July 3 training cutoff. This compares conditional panel scores on 3,252 matched sessions (801 DPs) in the same 12 markets. The digit comparison sums panel probabilities for each digit in every model. V3 itself ranks panels and does not predict timing.

| Model | Any digit hits | Top 30 | Conditional log loss |
|---|---:|---:|---:|
| V3 | 185 | 309 | 4.491315 |
| Previous joint | 186 | 301 | 4.493344 |
| Both role inputs | 197 | 305 | 4.491295 |
| Equal blend of V3 and both | 174 | 317 | 4.490411 |

The digit gain over V3 was 0.37 percentage points, paired interval −0.23 to +0.98. The log-loss difference interval also includes zero. A higher Top 30 count in the blend coincided with fewer digit matches.

## Prospective test started December 19, 2026

At 04:03:01 IST, before scheduled results, [forward.py](forward.py) recorded a local CSV for December 19–25 with 196 possible sessions, including closures. The frozen history ends December 17. Each date uses that same snapshot. This pre-day variant omits Open and all intraday inputs. It tests timing, digit containment and comparison with pre-day V3. It cannot validate the intraday improvement. For that test, collect publication timestamps and freeze each forecast before its target using only results published by then.

The file is `dp-forward-20261219.csv`. Its SHA-256 is `d579e4e7b717000f5083d016ed3cf7a0cd617a00ea7708d764c47bace2101181`. Grade once against a separate completed chart snapshot with the same charts schema used in the replay.

```sh
python -B -m research.dp_joint_v2.forward dp-forward-20261219.csv --charts outcomes.json --sha256 d579e4e7b717000f5083d016ed3cf7a0cd617a00ea7708d764c47bace2101181
```

Report unmatched sessions separately. Compare digit hits only on shared V3 sessions. Score the timing and joint probabilities using Brier loss. A zero matched count means results are pending. No automatic result collection is enabled.
