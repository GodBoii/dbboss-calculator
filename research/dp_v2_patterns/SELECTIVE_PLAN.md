# Selective DP calls — comparison plan

The target is precision above 50% among issued calls. A call is a single market, date and stage. A hit requires exactly two distinct digits. Triples miss. Report Open, Close before Open and Close after the market's declared Open separately. Both Close stages share outcomes. Skipped draws score neither hits nor misses. Count calendar weeks including silent weeks.

## Chronology

Use the [long archive](../dp_preopen/LONG_HISTORY.md) plus the [40 later rows](../dp_preopen/VALIDATION.md) with at least 180 earlier draws per market. Search using 2023–24, validate in 2025, confirm in January–June 2026, and report July 1–December 22 separately. All dates have been studied before and production parameters overlap some periods. This is retrospective. July–December labels do not choose new patterns. A fresh prospective record is still necessary.

Use only prior dates for both before-Open stages. After Open additionally allow the same market's declared full Open. Separately explore a timing scenario with peers scheduled at least 45 minutes earlier and report it as hypothetical because the archive lacks publication timestamps. Do not use the target Close in any features.

## Selection

- Search calendar, market, recent history, panel shape, lag, gap, previous peer activity and declared Open patterns as applicable. Evaluate single conditions and combinations of up to three. Require at least 40 calls in 2023–24, 20 in 2025 and 10 in January–June 2026. Keep the strongest training patterns by Wilson lower bound within each size and stage. Rank finalists on the minimum precision across the three development periods, breaking ties by pooled Wilson lower bound. Compare the leading rule per stage and timing scenario, plus a union of up to five distinct rules exceeding 50% in each development period. Deduplicate union calls.
- Compare regularized logistic and shallow boosted models trained through 2024, with thresholds set for approximately one, two and four calls per week using 2025 scores. Choose one per stage by minimum 2025 and first-half 2026 precision, breaking ties by support. Require at least 10 confirmation calls. No weekly quota or future weekly ranking during evaluation.
- Check the previously observed 1.0.84 after-Open 30% filter (30/54 across 2026) as a named exploratory comparison. Also measure the top tails of the current card using first-half thresholds for one, two and four weekly calls. Never change the meaning of the card's 50% badge based on a retrospective threshold.

## Reporting

Show calls, hits, precision, active weeks, calls per week and uncertainty. Compare against the full-population rate. A point estimate over 50% is an exploratory result. For a reliability claim require over 50% in validation, confirmation and evaluation, at least 20 evaluation calls over at least 10 weeks, and a one-sided lower bound above 50% after allowing for all reported policies, with a week-level resampling check. Retain production if no rule qualifies. Record misses and weeks without calls.
