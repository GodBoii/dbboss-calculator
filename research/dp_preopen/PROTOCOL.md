# Pre-Open DP occurrence experiment

Reference build 0994996 (1.0.82). Research only. This design is recorded before computing the candidate scores. These dates have been studied before, including during development of production fits. This is a retrospective comparison and cannot establish prospective performance.

## Population

Use the two archived sources in replay.cjs, the same 14 markets as the December timing audit, at least 180 complete prior draws and the production calendar cutoff. For each market-date issue both estimates before Open, excluding all target-day records from every market. Score each side separately conditional on SP or DP. A triple excludes only that side. The comparison concerns occurrence, independent of any shortlist of exact panels. Model input history can start before July 2025. The chart loader's live availability and span checks are outside this model replay.

## Timing

Start training rows July 2025. Refit at the beginning of each month using only earlier months. Start collecting out-of-month ensemble inputs January 2026. Use May through July 2026 for candidate selection, August through November for audit, and December 1–17 for a short stability check. Earlier audit outcomes may train subsequent months under this fixed procedure. Never reselect or retune on audit or December.

## Comparisons

- Controls are the exact production probability, 25%, and a ridge intercept correction to production log odds.
- Calendar estimates use shrunk market and weekday effects. Recalibration estimates a slope correction to production. Distribution features measure raw DP mass, within-type concentration, top-ten lift and excess mass on panels seen in the last 30 draws. Compare own-side residuals with joint Open and Close residuals and a shallow boosted interaction model. Both sides' distributions are available before Open.
- Also compare an adaptive mixture weighted by cumulative out-of-month log loss. No tuning search. All hyperparameters are fixed in score.py.

Choose at most one per side by lowest May–July Brier among candidates improving Brier and average precision against both production and intercept. If none qualify, describe the lowest selection Brier candidate as exploratory only. Require improved audit log loss, average precision, at least equal daily top-five DP hits, and a positive lower bound on paired Brier gain against **both** controls. Use 20,000 resamples of calendar weeks shared across markets, 97.5% two-sided intervals to account for the two phases. Also require no December log loss regression versus either control. Report all candidates, monthly and market stability, and strict above-50% calls. Rank ties split credit at the fifth place. Actual daily participation is known retrospectively, so daily hits are diagnostic only. No automatic rollout even on a pass.
