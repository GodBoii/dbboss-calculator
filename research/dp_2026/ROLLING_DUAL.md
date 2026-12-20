# 2026 DP coming and exact DP patte: rolling-origin audit

**Keep the live forecasts unchanged.** A simple regularized frequency ranker is the best candidate to test prospectively for Close. It placed 16 of 44 actual December Close DPs in its Top 20, versus 9 for the pooled 2026 control. The improvement is concentrated in three partial calendar-week blocks. The separate occurrence test did not hold up in December.

## Evaluation and targets

- Input: the same two local chart snapshots as [the earlier January-start study](REPORT.md). Filter to 2026 before making features. Covered **January 1–December 17**, 14 markets, and 4,189 market-days. No later outcomes were in these local source files. No production weights, pre-2026 history, forum signals, or other markets' same-date results. The archive records outcomes, not original publication times; a timestamped forward test remains necessary.
- **DP coming:** probability for double panels (two distinct digits) against all outcomes, including triples. Lower Brier and log loss are better. JSON separately scores conditional SP/DP Brier, the target the app displays; this comparison estimates and removes triple mass using past data.
- **DP patte:** one exact result among 90 legal DPs. Top-20 hits are measured both on actual DP outcomes and on all scheduled outcomes; a uniform twenty-panel set covers 22.22% of DPs. These 20 are a standalone ranking, not the app's additional list that excludes DPs in its general Top 10.
- Separate Open, Close before Open, and Close after same-market Open has been declared. January starts from pooled online priors, with all feature counts updating only after the entire day. Starting in February, regressions fit each month using only earlier outcomes. Candidate identity is reselected monthly on earlier rolling forecast scores only, with at least 60 past DPs. December chooses once using February–November scores; weights are fit through November with December features updating only from previous dates. December was used in earlier repository research, so it is not fresh prospective evidence.
- Predeclared criteria: decrease Brier by at least 0.001, or gain at least three percentage points in conditional Top-20 coverage, plus a favorable paired weekly 95% interval in February–November and no December regression on that metric. A small grid searches market, weekday, recency, repeated/single digit roles, and declared-Open inputs. There are 28 timing rules and 33 panel rules in all, including shared controls; the weekly intervals do not adjust for search multiplicity. December has only three weeks, so no weekly interval is claimed there.

## Exact DP patte

| Phase | Available 2026: pooled → sequential selection | December 1–17: pooled → frozen candidate |
| --- | ---: | ---: |
| Open | 251/1,135 → 239/1,135 (22.11% → 21.06%) | 13/46 → 12/46 |
| Close before Open | 224/988 → 228/988 (22.67% → 23.08%) | 9/44 → 16/44 |
| Close after Open | 224/988 → 228/988 (22.67% → 23.08%) | 9/44 → 16/44 |

The December Close candidate was the higher-regularization exact-frequency conditional logit. It chiefly uses earlier pooled, market and weekday panel counts at several timescales. It had 212/858 hits vs 200 for pooling in February–November **as a fixed candidate chosen after that pre-December period**. The policy that actually reselected month by month had 197/858 vs 200 in those months, and its full-year paired coverage change was +0.40 points (95% weekly interval −3.54 to +4.27). In December it improved conditional panel log loss (4.5720 → 4.4878), but the 16 hits were only 16/214 (7.48%) across all Close outcomes. It did not need the declared Open to get those hits. At Top 18, it caught 205/988 yearly and 15/44 in December, versus the earlier [Jan-start Close ranker](MARKET_DAY.md) at 230/988 yearly and 10/44 in December on the same outcomes. Better December performance did not translate into a better annual result.

Open recency was the best pre-December fixed candidate on Top 20 (230/994 vs 218 for pooling) but lost to pooling in December. Full-year Open sequential selection also lost to the uniform list's 22.22% expected coverage.

## DP coming

| Phase | Available 2026 Brier: pooled → sequential | December Brier: pooled → frozen candidate |
| --- | ---: | ---: |
| Open | .197763 → .198043 | .172068 → .171756 |
| Close before Open | .180402 → .179878 | .164351 → .166822 |
| Close after Open | .180402 → .179301 | .164351 → .165980 |

The Close-after-Open rule using shrunk market, weekday, and declared Open kind led February–November; the sequential policy improved Brier there from .181441 to .180065 (paired 95% interval for the change −.002811 to −.000054). That gain did not repeat in December. Full-year Close-after-Open Brier change was −.001101, with the interval crossing zero (−.002390 to +.000043). No rule met the criteria to replace the simple baseline or emit live DP calls. At a hypothetical 35% threshold (diagnostic only), the Close-after-Open selection caught 14 of 29 full-year calls and 2 of 6 December calls. None of the three selected forecasts reached 50%.

An independent simpler 2026-only check found that Close was DP on 324/1,135 days with a DP Open versus 664/3,054 with non-DP Opens; December was 12/46 versus 32/168. Adding that one observed feature reduced Brier from .181013 to .180313 versus its identical no-Open control, but did not beat the stronger published model. This is weak corroboration that declared Open type is worth tracking, not evidence for an alert or production replacement. Shipped models that used older training are not eligible in this 2026-only evaluation.

## Reproduce

Run from the repo root using the existing [DP research dependencies](../dp_joint_v1/REPORT.md):

    python -B -m research.dp_2026.rolling_dual
    python -B -m unittest discover -s research/dp_2026

The first command emits counts, Top 1/5/10/18/20/30, unconditional and conditional timing scores, candidate IDs, monthly stability, and bootstrap comparisons. Use --output to save the JSON. The local audit script in scripts/ independently measures the actual UI paths for a short window; that is deliberately not used as a 2026-training baseline. The next useful check would be to freeze the exact-frequency Close model and baseline before new outcomes, then accumulate at least 200 new actual DPs and compare the same Top-20 lists without tuning on the results.
