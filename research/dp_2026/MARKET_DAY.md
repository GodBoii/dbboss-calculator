# 2026 Close after Open by market and weekday

The adjustments did not reliably improve timing or Top 18 coverage. Keep production unchanged. The archive includes January 1 to December 17. December is part of the year-to-date sample. All figures are historical.

| Period | Close sessions | Actual DPs | Baseline hits | Monthly selection | Exploratory fixed rule |
|---|---:|---:|---:|---:|---:|
| January startup | 369 | 86 | 14 | 14 | 17 |
| February–September | 2,938 | 698 | 164 | 157 | 160 |
| October–December 17 | 882 | 204 | 52 | 44 | 54 |
| December 1–17 | 214 | 44 | 10 | 8 | 12 |
| Year through December 17 | 4,189 | 988 | 230 | 215 | 231 |

A hit means the exact Close panel appeared among 18 distinct DPs. The baseline covered 230/988 DPs (23.28%) or 230/4,189 sessions (5.49%). December coverage was 10/44 (22.73%) or 10/214 (4.67%). A uniformly sampled list would cover 18/90 or 20% of DPs on average.

## Time and market patterns

Monday had 196 DPs in 674 sessions (29.1%) and Sunday 25 in 248 (10.1%). Milan Day had 95/289 (32.9%) versus Milan Night 56/288 (19.4%). The markets operating on different days vary, and these raw rates do not establish predictive gains. December has only 10 Sunday sessions and zero Sunday DPs, so its Sunday coverage is undefined.

Lower timing Brier scores mean better probability estimates. Across the year, baseline and monthly selection scored 0.178932 and 0.179156. December scores were 0.164925 and 0.165032. Extra weekday weighting scored 0.178907 for the year but 0.165032 for December. The paired weekly 95% interval for its year-to-date change spans −0.000140 to +0.000092.

## Method

Use [the 2026-only source filters](transfer.py) and [Close features](CLOSE.md). January uses earlier dates' pooled Close counts with one initial count per panel and an initial DP rate of 5/20. Tied panels follow stable panel order. January's pooled baseline does not use Open features. From February, refit the [P timing and PSE shape panel model](PATTE.md) monthly on previous 2026 months. Other-market inputs assume a 30-minute scheduled lead. Historical publication timestamps are unavailable.

Test eight timing variants and 25 panel variants. Timing starts with market, weekday and Open features. Adding a duplicate market or weekday block reduces regularization for those effects. Additional variants use market by weekday, each grouping by Open DP status, and a pooled block. Panel scores compare observed versus expected prior DP frequencies for exact panels, repeated digits, single digits and sums. Shrink with four prior counts for exact panels and 20 for each digit grouping. Apply log adjustments at −0.25, +0.25 and +1 within each grouping or pooled across groups. Update counts after each complete date.

Monthly selection uses the baseline through March. April–September chooses by earlier months' timing error or Top 18 hits. October–December freezes the rule chosen in April–September, with monthly coefficient refits. The selected market adjustment won 134 versus 131 in April–September but lost 44 versus 52 later. The earlier study already examined these months.

The exploratory market-by-Open adjustment at −0.25 was identified after inspecting results. It gained three startup hits and lost two over February–December (214 versus 216). Its year-to-date hit change interval spans −0.43 to +0.43 percentage points. Its 12 December hits are inconclusive given 44 DPs and multiple comparisons. Weekly bootstrap intervals use 5,000 resamples, omit search uncertainty and are especially unstable over partial months.

## Reproduction

```sh
python -B -m research.dp_2026.market_day --output comparison.csv
python -B -m unittest discover -s research/dp_2026
```

The summary groups sessions by window, month, market, weekday and market–weekday. Unprefixed hits and coverage describe monthly selection. The fixed CSV compares individual candidates. The draws CSV contains historical outcomes and ranked lists. The exploratory columns combine the fixed market-by-Open ranking with extra weekday timing weight.
