# Close DP timing and exact panel rankings in 2026

Keep the [previous model](CLOSE.md) unchanged. Wider rankings improved in an exploratory comparison. The first pick and timing estimates regressed.

## Data and selection

Use the same 4,189 Close sessions in 14 markets as the preceding study. All dates, history and fitted coefficients come from 2026. Start history in January. Refit monthly from April on earlier dates. Assume the declared Open is available. Other market results require a scheduled lead of at least 30 minutes. The archive lacks publication timestamps.

Select on April–September (2,232 sessions, 548 DPs). Compare on October 1–December 17 (882 sessions, 204 DPs). This period was studied repeatedly. Choose timing by lowest Brier error and ranking by lowest conditional log loss over 90 DP panels. Lower is better for both. One-digit scores sum the probabilities of the 18 panels containing each digit. SP and triple results count as misses for every list size.

## Patterns

Test all 32 subsets of five groups alongside the existing history features.

- P uses the declared Open patta, type, digit overlap and repeated digit.
- S uses Open Sutta, same Sutta, paired digits five apart and parity.
- E uses earlier markets, DP clustering, overlap and digit roles.
- H uses gaps, recency with half-lives of 7 and 35 observed dates, local frequencies and reversed digit roles.
- T uses historical transitions from similar Open panels, Suttas and panel types, digit offsets, sum, spread and parity.

The previous model uses P for timing and E for ranking. The initial search chose P and PSE respectively. A separate selection maximizing April–September Top 10 hits chose PS, with 74 validation hits and only 21 later hits. E retained the most validation hits for a single digit.

A second exploratory pass after seeing the comparison added six variants. Rank features include digit identities, cyclic distance, same parity, sum relationships and shifted Open digits. Compare E, PSE and PSEHT with two regularization strengths. Timing alternatives are a simple market/weekday/Open-type logistic model, a shallow boosted tree and their average. The selected exploratory model uses simple logistic timing and a PSE shape ranker. Each pass also tests the mean probabilities of its five lowest validation log-loss rankers.

## October through December 17

| Model | Timing error | Panel log loss | One digit | First | Top 5 | Top 10 | Top 18 | Top 30 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Previous | .174843 | 4.498361 | 47 | 4 | 13 | 22 | 45 | 77 |
| Initial selection | .174843 | 4.496837 | 41 | 1 | 13 | 24 | 42 | 74 |
| Exploratory selection | .175321 | 4.481176 | 49 | 3 | 10 | 25 | 52 | 79 |
| Exploratory blend | .175321 | 4.484375 | 45 | 3 | 10 | 25 | 49 | 82 |

The exploratory Top 18 matched 52/204 DPs (25.49%) and 52/882 total sessions (5.90%). The monthly change was +10 in October, −4 in November and +1 in December. First-pick hits fell to 3/882. The 95% paired weekly bootstrap interval for the change in conditional log loss was −0.0453 to +0.0137. The change in timing error ranged from −0.000245 to +0.001173. Both include zero and omit the uncertainty from searching many variants.

## Reproduce

Run from the repository root with [the original dependencies](../dp_joint_v1/REPORT.md).

```sh
python -B -m unittest discover -s research/dp_2026
python -B -m research.dp_2026.patte --output factorial.csv
python -B -m research.dp_2026.patte --explore --output shapes.csv
```

Each run writes a summary and a companion .draws.csv with historical results, timing estimates, digit and ordered Top 30 predictions. The previous row combines two prior components and is excluded from the five-model blend.
