# V2 one-digit appearance study

The four research stages tested 1,668 settings on the same one-digit budget. The primary and guarded screens alone produced 1,317 distinct forecast sequences. None established a repeatable gain over choosing the highest appearance probability from V2. The deployed prediction logic was left alone.

## Results

| Rule | Jul–Aug (858) | Sep (462) | Oct (418) | Nov (318) | Nov change vs V2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| V2 one-digit baseline | 279 | 127 | 128 | 85 | — |
| Fixed digit 7, chosen on Jul–Aug | 256 | 119 | 127 | 90 | +1.57 pp |
| Best single feature | 254 | 146 | 140 | 85 | 0.00 pp |
| Add a second feature | 257 | 143 | 146 | 85 | 0.00 pp |
| Blend with a learned model | 255 | 141 | 145 | 85 | 0.00 pp |
| Guarded adjustment, exploratory | 279 | 129 | 133 | 84 | −0.31 pp |

The strongest primary feature used the same-digit present/absent state in the previous draw to estimate next-draw appearance across markets. It examined the last five draws of each market and added its standardized score to V2. It gained 19 September hits and 12 October hits, then tied V2 in November. Adding pooled same-weekday frequency over 160 draws gained six more October hits, gave back three September hits, and still tied in November. The selected learned blend used a logistic model with C=0.1 and 15% weight. Boosted-tree candidates were also tested. The rule that favored the best of the three variants required positive September and October gains and no development loss. No primary finalist met that criterion.

The follow-up kept V2 unless the proposed change passed checks on the V2 probability margin and on prior-day results. Its finalist added a small pooled weekday term, required a V2 top-two probability gap at most 0.03, and required a net gain of at least one hit for the proposed side over the previous 12 scored dates. It switched six November calls and lost one net hit. November had already been scored by the primary screen, so this follow-up is exploratory.

Digit 7 produced five more November hits than V2 and lost hits in all three earlier periods. Its November date-bootstrap 95% interval was **−2.16 to +5.31 percentage points**. The comparable intervals for the three primary finalists were approximately ±4 points. The expected score of a uniformly random digit in November was 85.8/318 (26.98%), computed from the observed number of distinct digits per panel. V2 hit 85/318 (26.73%). A one-point lift is about three hits at this sample size.

## Historical patterns

![Digit-frequency heatmaps and hit-rate comparisons](historical-patterns.png)

The most frequent digit across markets was 7 in July (31.49%), 0 in August (28.96%), 5 in September (30.09%), 6 in October (31.34%), and 4 in November (29.87%). The heatmaps show stronger differences in some individual markets, but the local, pooled, weekday, and transition rules that tried to use them did not produce a sustained gain.

## Data and verification

- The study used 1,028 Monday–Thursday market-dates across 13 enabled markets, from July 6 through November 26, 2026 IST. Each date contributed one Open and one before-Open Close forecast if its completed results were available. A hit means the one chosen digit appears anywhere in the panel. A repeated digit contributes its panel probability once.
- The research reused the frozen [weekday panel source](../../backtest_reports/2026-11-29/weekday-panel-source.csv.gz) and the end-of-day outcomes documented in the [chart audit](../../backtest_reports/2026-11-29/jodi-close-audit.md). Five November 26 night-market draws from the earlier eight-day PDF were absent from this frozen study slice. All 198 shared panel picks and hit flags matched that PDF. Supreme Night had no app forecast. Corroborated alternate results were scoring-only.
- V2 probabilities came from the exact internal distribution used for its present-digit pair, exported at source revision a15248d. Derived features only saw chart dates strictly before the forecast. July–August supplied model training, September and October supplied the primary selection, and November supplied the holdout. This is a retrospective holdout for these added rules. Earlier V2 training and other research used overlapping historical data.
- The 1,008 primary settings cover 24 feature families, seven draw windows, and six signed weights. Stage two tried 92 additions from other feature families. Stage three tried 28 logistic and boosted-tree blends. Stage four tested 540 narrow-margin and past-performance rules. Dates were resampled as groups across all markets and both sides. Reported intervals are pointwise and can miss dependence across dates.

## Reproduce

From the repository root, use Python with NumPy, scikit-learn, and Matplotlib. This run used NumPy 2.4.5, scikit-learn 1.8.0, and Matplotlib 3.10.9.

~~~powershell
$study = 'research/v2_one_digit_2026_11'
$source = 'backtest_reports/2026-11-29/weekday-panel-source.csv.gz'
$marginals = "$study/one-digit-v2-marginals.jsonl.gz"
python "$study/one_digit_study.py" $source $marginals $study
python "$study/guarded_one_digit.py" $source $marginals "$study/guarded-results.json"
~~~

- Frozen marginal export SHA-256 is 7616cbc09324b3d9244c2107e1ee85c8b4d8d791d27e7e83616fbe99bd1dbc9a.
- Frozen weekday chart SHA-256 is 868050ab8b4f0e0a095a600200b8929252c5bf1b6b9d9e3c2a7035e86b46141a.
- [Full primary screen](candidate-screen.csv), [primary results](results.json), and [guarded results](guarded-results.json).
