# Close after declared Open, 2026 only

The Open patta improved the probability estimate for Close DP. Predicting one digit inside that DP remains uncertain. The selected model matched 47 of 882 sessions, compared with 49 from the [prior experiment](REPORT.md). No live changes.

## Design

Use 4,189 completed market dates across 14 markets from January 1 to December 17. All fitting targets are Close outcomes. The two 2026 archive snapshots and filters are described in [transfer.py](transfer.py). January–March initialize history. Refit each month from April onward on earlier months. Select timing by lowest Brier score and digit ranking by most hits in April–September (2,232 sessions). Compare October 1 through December 17 (882 sessions, 204 DPs). These dates have been inspected in previous experiments.

All models use past dates, including historical panel frequencies, market, weekday and recent Close outcomes. Timing uses regularized logistic regression. A conditional panel model sums the probability of all 18 panels containing each digit. A hit requires a Close DP containing the single highest-ranked digit. SPs and triples count as misses. The probability of the joint event equals estimated DP probability times conditional digit probability.

- P uses the full declared Open patta, its type, digit counts and repeated digit. For candidate Close panels it measures overlap and repeated or single digit matches.
- S uses Open Sutta (sum modulo ten), parity, digit group, same Sutta and paired digits five apart. P implicitly determines S, so adding S tests an explicit representation.
- E uses other markets scheduled at least 30 minutes earlier than Close, including those after this market's Open. It counts earlier DPs, each market's result type, digit roles, Suttas and digit presence. Interaction terms include overlap between Open digits and earlier DPs. Repeat with a 60-minute lag. Actual publication timestamps are unavailable.

## Results

Lower timing error is better. Lag columns show correct digits across all 882 sessions. Models using only history, P or S are unaffected by the lag.

| Added inputs | Apr–Sep digit hits | Oct–Dec timing error, 30 min | Hits, 30 min | Hits, 60 min |
|---|---:|---:|---:|---:|
| History alone | 106 | 0.176330 | 38 | 38 |
| P | 113 | 0.174843 | 38 | 38 |
| S | 123 | 0.176287 | 43 | 43 |
| E | 131 | 0.175979 | 47 | 48 |
| P + S | 122 | 0.175020 | 37 | 37 |
| P + E | 127 | 0.174181 | 43 | 45 |
| S + E | 127 | 0.176246 | 50 | 52 |
| P + S + E | 130 | 0.174775 | 41 | 46 |

The 30-minute selection chose P for timing and E for digit ranking. Keep that choice for the delay check. The selected digit rate was 47/204 (23.04%) conditional on DP versus a 20% uniform-digit benchmark. Across all sessions the gain over history alone was 1.02 percentage points with a paired 95% interval from −0.23 to +2.29. Seven of the nine extra hits came in December. Equal averaging over all combinations containing P, S or E respectively yielded 38, 47 and 44 hits at 30 minutes.

The prior model trained on both sessions. Matching its exported Close rows by date, market and panel gave timing error 0.176306 versus 0.174843 now. The paired change interval was −0.002653 to −0.000248 using 5,000 weekly resamples. October, November and partial December each improved. The intervals omit model search and archive revision uncertainty.

Open DP was followed by Close DP in 71/226 cases (31.42%). Other Open results were followed by Close DP in 133/656 (20.27%). Of 95 sessions with estimated probability at least 30%, 36 were DPs and nine also matched the digit. Of 20 at or above 35%, ten were DPs and four matched. Small exploratory subsets cannot establish a reliable cutoff. S + E for digits and P + E for timing performed best in hindsight only.

## Reproduce

From the repository root using the [original dependencies](../dp_joint_v1/REPORT.md), run the following. The CSV includes actual results and is for historical comparison.

```sh
python -B -m unittest research.dp_2026.test_close research.dp_2026.test_transfer
python -B -m research.dp_2026.close --output dp-close-2026.csv
```

Recreate the previous comparison file with the command in [the earlier report](REPORT.md). Use only its Close rows. Its p_dp column corresponds to selected_dp in the new CSV.
