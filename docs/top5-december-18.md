# Top 5 Sutta follow-up · December 18, 2026

**Keep production unchanged.** The new V2 Close challenger gained five hits in the two-day replay. All five came from December 16. The strongest prospective evidence so far is a one-hit gain for the earlier V2 shadow on the seven night markets of December 17.

## What was genuinely forecast

The [December 17 night ledger](../backtest_reports/2026-12-17-sutta-night.jsonl) was committed at 18:29 IST in 4529305. All 14 outcomes are resolved. The primary feed lacked Madhur Night. The Cloudsoft independent chart and [Dreams 10](https://dreams10.in/chart/panel/madhur-night) both reported 349–67–250. The independent feed matched 68 other overlapping draws with a disagreement on October 21. Only the missing December 17 pair was added to the offline research snapshot. No production source checks changed.

| Night market | Jodi | V1 hits | V1 shadow | V2 hits | V2 shadow |
|---|---|---:|---:|---:|---:|
| Sridevi Night | 21 | 0 | 0 | 1 | 1 |
| Madhur Night | 67 | 2 | 2 | 1 | 2 |
| Supreme Night | 68 | 1 | 0 | 1 | 1 |
| Milan Night | 47 | 1 | 1 | 2 | 2 |
| Rajdhani Night | 07 | 1 | 2 | 1 | 1 |
| Kalyan Night | 70 | 1 | 1 | 1 | 1 |
| Main Bazar | 16 | 0 | 0 | 0 | 0 |
| **Total** | | **6/14** | **6/14** | **7/14** | **8/14** |

V2 shadow recovered Open 6 at Madhur Night and Open 0 at Rajdhani Night. It displaced Close 7 at Rajdhani Night. V1 shadow recovered the same Rajdhani Open and lost Supreme Night Close 8. The earlier [day versus night hypothesis](top5-december-forward.md) failed to repeat. V1 led by eight night hits on December 16 and trailed by one on December 17.

## Two-day replay

All other comparisons below are retrospective. V1 and V2 are reconstructed production lists. Only the earlier night lists above have a pre-result ledger. The December 1–15 dates influenced production tuning. The new experts were designed after seeing December 16–17. The comparisons cannot measure a stable future edge.

| Phase | V1 | V1 Hedge | V1 Guard | V2 | V2 Hedge | V2 Guard |
|---|---:|---:|---:|---:|---:|---:|
| Dec 16 pre-Open, 28 | 16 | 16 | 18 | 11 | 17 | 15 |
| Dec 17 pre-Open, 28 | 9 | 11 | 11 | 15 | 13 | 15 |
| Both dates Open, 28 | 11 | 10 | 12 | 11 | 10 | 11 |
| Both dates Close, 28 | 14 | 17 | 17 | 15 | 20 | 19 |
| Both dates pre-Open, 56 | 25 | 27 | 29 | 26 | 30 | 30 |
| Adjusted Close, 28 | 15 | 16 | 16 | 13 | 18 | 14 |

Adjusted Close uses the declared Open panel and is scored separately. Both production versions missed 18 of 56 pre-Open outcomes. December 16 had five Close 3s in 14 draws after only four in the preceding 100. December 17 instead had four Close 7s and one Close 3. Repeating yesterday's most frequent digit has weak support.

The [model](../scripts/sutta_december_experts.py) compares 24 five-digit lists per baseline per pre-Open phase, including both frequent and infrequent digits, distinct panel digits, and modulo-ten changes from prior Open and Close at lags 1, 2 and 7. Adjusted Close adds a pair of Open-conditioned lists. Ties favor the baseline order and then numeric order. Pattern counts use only December. Baseline ranks retain the app's original history. Each list and its complement start with equal weight. After a whole date, a list's weight is multiplied by exp(0.15 × (hits − draws/2)), adapting [Freund and Schapire's multiplicative weights method](https://www.eecs.harvard.edu/cs286r/courses/fall10/papers/hedge.pdf). Hedge picks the top five weighted votes. Guard permits one replacement when vote share improves by more than five points. Neither vote share nor the earlier ridge score is a calibrated probability.

V2 Hedge Close recovered nine hits and lost four. On December 16 it gained Main Bazar, Milan Night, Rajdhani Day, Rajdhani Night, Sridevi, Sridevi Night and Supreme Night, losing Kalyan and Supreme Day. On December 17 it recovered Supreme Night and Time Bazar, losing Rajdhani Night and Sridevi Night. On December 8–15 it trailed 52/100 to 65/100. Guard Close gained six and lost two on December 16–17, but trailed 55/100 to 65/100 on December 8–15.

Shuffling Close outcomes between markets within each date preserved the daily digit concentrations. With the original lists held fixed, 4,871 of 50,000 shuffles matched or beat the five-hit gain. This is an exploratory check of market assignment, assuming exchangeable markets. It does not correct for comparing multiple models, retrain on shuffled histories or establish statistical significance.

## Next test and reproduction

The [December 18 pre-Open ledger](../backtest_reports/2026-12-18-sutta-pre.jsonl) was committed at 09:28 IST in d63a39e. The primary endpoint is hedge2 against v2 on the 14 pre-Open Close lists. Report recoveries and displacements on matched results. Treat other columns as exploratory. No December 18 day results were available to any night model at capture. This differs from the December 17 evening ridge and shadow run. Preserve the lists as recorded. Live scoring runs on demand and may leave missing chart results pending.

The [input snapshot](../backtest_reports/2026-12-18-sutta-input.json) contains December panels and production ranking exports. Reproduction starts at the rankings. Regenerating the base rankings requires the longer application histories. Run from the repository root with Node and Python with NumPy.

```powershell
python scripts/check_sutta_december_experts.py
python -m unittest discover -s scripts -p 'test_sutta_december*.py'
node scripts/score-sutta-december.cjs backtest_reports/2026-12-17-sutta-night.jsonl backtest_reports/2026-12-18-sutta-input.json
node scripts/score-sutta-december.cjs backtest_reports/2026-12-18-sutta-pre.jsonl
```
