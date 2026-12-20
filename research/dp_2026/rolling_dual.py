"""Strictly 2026 rolling audit of DP occurrence and exact Top 20 panels."""

import argparse
import json
from collections import defaultdict
from datetime import date, timedelta
from itertools import pairwise

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp, softmax
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from research.dp_2026.transfer import load

YEAR = "2026-"
PHASES = ("open", "close_before_open", "close_after_open")
DIGITS = "1234567890"
DP = tuple(
    sorted(
        a + b + c
        for i, a in enumerate(DIGITS)
        for j, b in enumerate(DIGITS[i:], i)
        for c in DIGITS[j:]
        if len({a, b, c}) == 2
    )
)
INDEX = {p: i for i, p in enumerate(DP)}
FACETS = tuple(
    np.array([fn(p) for p in DP])
    for fn in (
        lambda p: int(next(d for d in p if p.count(d) == 2)),
        lambda p: int(next(d for d in p if p.count(d) == 1)),
        lambda p: sum(map(int, p)) % 10,
    )
)
FACET_MEMBERSHIP = [np.eye(10)[g] for g in FACETS]
DEC = "2026-12"
POOL = "expanding_pool"
# Predeclared minimum effects; paired unit is a market-day, resampled by week.
BARRIER = {"brier": 0.001, "conditional_top20": 0.03}


def normalize(values):
    return values / values.sum(axis=-1, keepdims=True)


def panel_rate(counts, prior, strength):
    return (counts + strength * prior) / (counts.sum() + strength)


def rate(counts, prior, strength):
    return (counts[1] + strength * prior) / (counts.sum() + strength)


def odds(x):
    x = np.clip(x, 1e-6, 1 - 1e-6)
    return np.log(x) - np.log1p(-x)


def whole_day_arrays(rows, phase, *, query_rows=()):
    """Return features and labels; no outcome from a target date changes features that date."""
    if phase not in PHASES:
        raise ValueError(phase)
    if not rows or any(not day.startswith(YEAR) for day, _, _, _ in rows):
        raise ValueError("Expected only 2026 chart rows")
    if query_rows:
        days = {day for day, _, _, _ in query_rows}
        if len(days) != 1 or min(days) <= max(row[0] for row in rows):
            raise ValueError(
                "Query rows must refer to one future day beyond the history"
            )
    rows = sorted([*rows, *query_rows])
    if any(a[:2] == b[:2] for a, b in pairwise(rows)):
        raise ValueError("Duplicate market-date")
    dates = np.array([r[0] for r in rows])
    mvalues, market_idx = np.unique([r[1] for r in rows], return_inverse=True)
    market_identity = np.eye(len(mvalues))
    week_identity = np.eye(7)
    type_identity = np.eye(4)
    digit_identity = np.eye(10)
    all_timing, core, extra, shapes, simple_occ, simple_rank = [], [], [], [], {}, {}
    triple_rate = []
    panel_targets, outcomes = [], []
    timing_counts = defaultdict(lambda: np.zeros(2))
    triple_counts = defaultdict(lambda: np.zeros(2))
    panel_counts = defaultdict(lambda: np.zeros(len(DP)))
    slow, fast = np.zeros(len(DP)), np.zeros(len(DP))
    decay_timing = np.zeros(2)
    uniform = np.full(len(DP), 1 / len(DP))
    bounds = np.r_[0, np.flatnonzero(dates[1:] != dates[:-1]) + 1, len(rows)]

    def log_ratio(p, base):
        return np.log(p) - np.log(base)

    def collect(table, name, value):
        table.setdefault(name, []).append(value)

    prevday = date.fromisoformat(dates[0])
    for l, r in pairwise(bounds):
        day = date.fromisoformat(dates[l])
        wd = day.weekday()
        delta = (day - prevday).days
        slow *= 0.5 ** (delta / 90)
        fast *= 0.5 ** (delta / 30)
        decay_timing *= 0.5 ** (delta / 30)
        prevday = day
        pooled = panel_rate(panel_counts["all"], uniform, 45)
        recent = panel_rate(slow, pooled, 45)
        short = panel_rate(fast, pooled, 30)
        occ = rate(timing_counts["all"], 0.25, 20)
        occ_short = rate(decay_timing, occ, 30)
        for i in range(l, r):
            _, market, op, cl = rows[i]
            after = phase == "close_after_open"
            panel = op if phase == "open" else cl
            open_kind = len(set(op)) if after else 0
            open_sutta = sum(map(int, op)) % 10 if after else 0
            used_digits = set(map(int, op)) if after else set()
            keys = (
                ("market", market),
                ("weekday", wd),
                ("kind", open_kind),
                ("market_weekday", market, wd),
                ("weekday_kind", wd, open_kind),
                ("market_kind", market, open_kind),
            )
            ti = np.array(
                [
                    rate(timing_counts[key], occ, s)
                    for key, s in zip(keys, (36, 60, 70, 50, 80, 80))
                ]
            )
            local, weekday, transition, local_week, weekday_trans, local_trans = [
                panel_rate(panel_counts[key], pooled, strength)
                for key, strength in zip(keys, (45, 70, 70, 65, 80, 65))
            ]
            # Prior-only hierarchical frequency baselines, never today's aggregate.
            collect(simple_occ, POOL, occ)
            collect(simple_occ, "market_weekday", ti[0] + ti[1] - occ)
            collect(simple_occ, "recent_pool", occ_short)
            if after:
                collect(simple_occ, "open_kind_shrunk", ti[0] + ti[1] + ti[2] - 2 * occ)
            collect(simple_rank, POOL, pooled)
            collect(simple_rank, "recent_pool", recent)
            collect(simple_rank, "market_pool", local)
            collect(
                simple_rank, "market_weekday_pool", normalize(np.sqrt(local * weekday))
            )
            collect(simple_rank, "short_recency", short)
            if after:
                collect(
                    simple_rank,
                    "open_kind_pool",
                    normalize(np.sqrt(transition * local)),
                )
            # Numeric time/state, passed to monthly logistic models with different feature sets.
            basic = np.r_[
                market_identity[market_idx[i]],
                week_identity[wd],
                odds(occ),
                odds(occ_short) - odds(occ),
                odds(ti) - odds(occ),
            ]
            all_timing.append(
                (
                    basic,
                    np.r_[type_identity[open_kind], digit_identity[open_sutta]],
                    np.r_[
                        np.outer(
                            market_identity[market_idx[i]], week_identity[wd]
                        ).ravel()
                        * 0.4,
                        np.outer(
                            market_identity[market_idx[i]], type_identity[open_kind]
                        ).ravel()
                        * 0.4,
                        np.outer(week_identity[wd], type_identity[open_kind]).ravel()
                        * 0.4,
                    ],
                )
            )
            cols = [np.log(pooled * len(DP))]
            cols += [
                log_ratio(p, pooled)
                for p in (recent, short, local, weekday, local_week)
            ]
            core.append(np.column_stack(cols))
            # Repeated digit, unpaired digit and Sutta lift, marginalized over DP panels.
            role = [
                np.log((p @ membership)[groups] / (pooled @ membership)[groups])
                for membership, groups in zip(FACET_MEMBERSHIP, FACETS)
                for p in (recent, local, weekday)
            ]
            extra.append(np.column_stack(role))
            if after:
                both = np.array(
                    [len(used_digits.intersection(map(int, p))) for p in DP]
                )
                shapes.append(
                    np.column_stack(
                        [
                            log_ratio(p, pooled)
                            for p in (transition, weekday_trans, local_trans)
                        ]
                        + [
                            both,
                            np.isin(FACETS[0], list(used_digits)),
                            np.isin(FACETS[1], list(used_digits)),
                            FACETS[2] == open_sutta,
                            np.fromiter((p == op for p in DP), bool),
                        ]
                    )
                )
            panel_targets.append(INDEX.get(panel, -1))
            outcomes.append((panel in INDEX, len(set(panel)) == 1))
            triple_rate.append(rate(triple_counts["all"], 0.01, 100))
        # Deliberately update state only after ALL markets on this date were predicted.
        for _, market, op, cl in rows[l:r]:
            panel = op if phase == "open" else cl
            typ = len(set(op)) if phase == "close_after_open" else 0
            dp = int(panel in INDEX)
            triple = int(len(set(panel)) == 1)
            triple_counts["all"][triple] += 1
            keys = (
                "all",
                ("market", market),
                ("weekday", wd),
                ("kind", typ),
                ("market_weekday", market, wd),
                ("weekday_kind", wd, typ),
                ("market_kind", market, typ),
            )
            for key in keys:
                timing_counts[key][dp] += 1
                if dp:
                    panel_counts[key][INDEX[panel]] += 1
            decay_timing[dp] += 1
            if dp:
                slow[INDEX[panel]] += 1
                fast[INDEX[panel]] += 1

    timing = list(map(np.asarray, zip(*all_timing)))
    if phase != "close_after_open":
        timing[1] = np.empty((len(rows), 0))
    rank = [
        np.asarray(core),
        np.asarray(extra),
        np.asarray(shapes) if shapes else np.empty((len(rows), len(DP), 0)),
    ]
    return (
        dates,
        np.array([r[1] for r in rows]),
        np.array(outcomes).T,
        np.asarray(panel_targets),
        timing,
        rank,
        {k: np.clip(v, 0.001, 0.999) for k, v in simple_occ.items()},
        {k: np.asarray(v) for k, v in simple_rank.items()},
        np.asarray(triple_rate),
    )


def conditional_fit(x, target, regularization):
    """Regularized log-likelihood where each row has 90 competing panels."""

    def objective(w):
        scores = x @ w
        loss = logsumexp(scores, axis=1)
        residual = np.exp(scores - loss[:, None])
        residual[np.arange(len(x)), target] -= 1
        gradient = np.einsum("ijk,ij->k", x, residual)
        n = len(x)
        return (
            (loss - scores[np.arange(n), target]).mean()
            + 0.5 * regularization * (w @ w),
            gradient / n + regularization * w,
        )

    opt = minimize(
        objective,
        np.zeros(x.shape[-1]),
        jac=True,
        method="L-BFGS-B",
        options={"maxiter": 200},
    )
    if not opt.success:
        raise RuntimeError(opt.message)
    return opt.x


def monthly_forecasts(dates, y, target, timing, rank, occurrence, panels):
    t_main, t_open, t_inter = timing
    t_features = {
        "logit_main": np.column_stack([t_main, t_open]),
        "logit_interactions": np.column_stack([t_main, t_open, t_inter]),
    }
    p_main, p_roles, p_open = rank
    p_features = {
        "exact_freq": p_main,
        "digit_roles": np.concatenate([p_main, p_roles], axis=2),
    }
    if p_open.shape[-1]:
        p_features["declared_open"] = np.concatenate([p_main, p_roles, p_open], axis=2)
    # Each model starts with the simple online baseline; no full-year weights or
    # features are needed to produce January. February onward trains monthly.
    t_options = [
        (name, c, design) for name, design in t_features.items() for c in (0.05, 0.5)
    ]
    p_options = [
        (name, c, design) for name, design in p_features.items() for c in (0.03, 0.3)
    ]
    for name, c, _ in t_options:
        occurrence[f"{name}:{c}"] = occurrence[POOL].copy()
    for name, c, _ in p_options:
        panels[f"{name}:{c}"] = panels[POOL].copy()
    month_keys = np.array([d[:7] for d in dates])
    for month in np.unique(month_keys):
        train, score = month_keys < month, month_keys == month
        if (
            train.sum() < 100
            or (target[train] >= 0).sum() < 25
            or np.unique(y[train]).size < 2
        ):
            continue
        dp = train & (target >= 0)
        for name, c, design in t_options:
            model = LogisticRegression(C=c, solver="lbfgs", max_iter=300)
            model.fit(design[train], y[train])
            occurrence[f"{name}:{c}"][score] = model.predict_proba(design[score])[:, 1]
        for name, c, design in p_options:
            w = conditional_fit(design[dp], target[dp], c)
            panels[f"{name}:{c}"][score] = softmax(design[score] @ w, axis=1)
    for name in ("logit_main", "logit_interactions"):
        occurrence[name + "_shrunk"] = (
            occurrence[POOL] + occurrence[name + ":0.05"]
        ) / 2
    panels["regularized_blend"] = np.mean(
        [v for k, v in panels.items() if ":" in k] + [panels[POOL]], axis=0
    )
    return month_keys


def score_rows(y, triple, target, occurrence, panels, triple_p):
    # UI reports P(DP | SP or DP). Approximate that distinct probability using
    # the same past-only smoothed P(TP) estimate for every contender.
    dtype = np.int16
    dp_index = np.maximum(target, 0)
    ranked = {
        k: np.argsort(-q, axis=1, kind="stable").argsort(axis=1).astype(dtype)
        for k, q in panels.items()
    }
    rows = np.arange(len(y))
    tim = {}
    for k, p in occurrence.items():
        conditional_p = np.clip(p / (1 - triple_p), 0.001, 0.999)
        tim[k] = {
            "brier": (p - y) ** 2,
            "log_loss": -np.where(y, np.log(p), np.log1p(-p)),
            "conditional_brier": np.where(triple, np.nan, (conditional_p - y) ** 2),
            "p": p,
        }
    panel = {
        k: {
            **{f"top{i}": y & (r[rows, dp_index] < i) for i in (1, 5, 10, 18, 20, 30)},
            "log_loss": np.where(y, -np.log(panels[k][rows, dp_index]), np.nan),
        }
        for k, r in ranked.items()
    }
    return tim, panel


def select_by_month(months, timing, panels, y):
    # Predeclared objective and support gate. Require an earlier pool of
    # at least 60 DPs. Once December starts, no December outcome can affect
    # candidate choice or fitted coefficients; rolling feature counts can update.
    decisions = {}
    for m in np.unique(months):
        prior = (months >= "2026-02") & (months < m)
        if y[prior].sum() < 60:
            decisions[m] = (POOL, POOL)
            continue
        b = min(timing, key=lambda k: (timing[k]["brier"][prior].mean(), k))
        p = min(
            panels,
            key=lambda k: (
                -panels[k]["top20"][prior].sum(),
                np.nanmean(panels[k]["log_loss"][prior]),
                k,
            ),
        )
        decisions[m] = (b, p)
    return decisions


def selected(months, tables, decisions, pos):
    return {
        metric: np.concatenate(
            [tables[decisions[m][pos]][metric][months == m] for m in np.unique(months)]
        )
        for metric in tables[POOL]
    }


def mean(a):
    finite = np.isfinite(a)
    return float(a[finite].mean()) if finite.any() else None


def audit_scores(metrics, sel, y, kind):
    samples = {k: v[sel] for k, v in metrics.items()}
    if kind == "timing":
        p = samples.pop("p")
        return {
            **{k: mean(v) for k, v in samples.items()},
            "thresholds": {
                str(c): {
                    "calls": int((p >= c).sum()),
                    "hits": int(y[sel & (metrics["p"] >= c)].sum()),
                }
                for c in (0.3, 0.35, 0.4, 0.5)
            },
        }
    n_dp = int(y[sel].sum())
    return {
        "log_loss": mean(samples.pop("log_loss")),
        "hits": {k: int(v.sum()) for k, v in samples.items()},
        "conditional_top20": float(samples["top20"].sum() / n_dp) if n_dp else None,
        "overall_top20": float(samples["top20"].mean()),
    }


def paired_weeks(dates, diff, denom, seed=8281):
    """Percentile paired calendar-week bootstrap; does not correct search multiplicity."""
    weeks = np.array(
        [
            (
                date.fromisoformat(d) - timedelta(days=date.fromisoformat(d).weekday())
            ).isoformat()
            for d in dates
        ]
    )
    unique, idx = np.unique(weeks, return_inverse=True)
    numer = np.bincount(idx, weights=diff)
    total = np.bincount(idx, weights=denom)
    if len(unique) < 4:
        return {
            "weeks": len(unique),
            "difference": float(numer.sum() / total.sum()),
            "ci95": None,
        }
    chosen = np.random.default_rng(seed).integers(len(unique), size=(5000, len(unique)))
    ns, ds = numer[chosen].sum(axis=1), total[chosen].sum(axis=1)
    values = ns[ds > 0] / ds[ds > 0]
    return {
        "weeks": len(unique),
        "difference": float(numer.sum() / total.sum()),
        "ci95": np.quantile(values, [0.025, 0.975]).tolist(),
    }


def run_phase(rows, phase):
    dates, markets, (y, triple), target, timing, rank, ps, qs, tp_p = whole_day_arrays(
        rows, phase
    )
    months = monthly_forecasts(dates, y, target, timing, rank, ps, qs)
    tim, panels = score_rows(y, triple, target, ps, qs, tp_p)
    decisions = select_by_month(months, tim, panels, y)
    chosen_t = selected(months, tim, decisions, 0)
    chosen_p = selected(months, panels, decisions, 1)
    fixed_quarter = {"brier": (0.25 - y) ** 2}
    summary, stability = {}, {}
    valid = np.ones(len(dates), dtype=bool)
    slices = {
        "all_sequential": valid,
        "january_startup": months == "2026-01",
        "feb_to_nov": (months > "2026-01") & (months < DEC),
        "december": months == DEC,
    }
    for name, sel in slices.items():
        days = dates[sel]
        if not len(days):
            continue
        timing_scores = {
            key: audit_scores(v, sel, y, "timing")
            for key, v in ((POOL, tim[POOL]), ("selected", chosen_t))
        }
        timing_scores["fixed_quarter"] = {"brier": mean(fixed_quarter["brier"][sel])}
        panel_scores = {
            key: audit_scores(v, sel, y, "panels")
            for key, v in ((POOL, panels[POOL]), ("selected", chosen_p))
        }
        panel_scores["uniform"] = {
            "conditional_top20": 20 / 90,
            "expected_hits": int(y[sel].sum()) * 20 / 90,
        }
        timing_delta = chosen_t["brier"][sel] - tim[POOL]["brier"][sel]
        rank_delta = chosen_p["top20"][sel].astype(int) - panels[POOL]["top20"][
            sel
        ].astype(int)
        summary[name] = {
            "draws": len(days),
            "markets": len(np.unique(markets[sel])),
            "dp": int(y[sel].sum()),
            "triple": int(triple[sel].sum()),
            "timing": timing_scores,
            "panels": panel_scores,
            "paired_selected_minus_pool": {
                "brier": paired_weeks(days, timing_delta, np.ones(len(days))),
                "conditional_top20": paired_weeks(days, rank_delta, y[sel])
                if y[sel].any()
                else None,
            },
        }
    for m, (b, p) in decisions.items():
        mask = months == m
        stability[m] = {
            "draws": int(mask.sum()),
            "dp": int(y[mask].sum()),
            "timing_method": b,
            "ranking_method": p,
            "brier_pool": mean(tim[POOL]["brier"][mask]),
            "brier_selected": mean(chosen_t["brier"][mask]),
            "top20_pool": int(panels[POOL]["top20"][mask].sum()),
            "top20_selected": int(chosen_p["top20"][mask].sum()),
        }
    dec = summary["december"]["paired_selected_minus_pool"]
    pre = summary["feb_to_nov"]["paired_selected_minus_pool"]
    # Report occurrence and list evidence independently; a credible model must
    # pass effect/support gate before December and not regress in December.
    gate = {}
    for metric, direction in (("brier", -1), ("conditional_top20", 1)):
        favorable = pre[metric]["difference"] * direction >= BARRIER[metric]
        decisive = min(np.array(pre[metric]["ci95"]) * direction) > 0
        replicated = dec[metric]["difference"] * direction >= 0
        gate[metric] = bool(favorable and decisive and replicated)
    selection = (months >= "2026-02") & (months < DEC)
    train_grid = {
        "timing_brier": {k: mean(v["brier"][selection]) for k, v in tim.items()},
        "panel_top20_hits": {
            k: int(v["top20"][selection].sum()) for k, v in panels.items()
        },
    }
    return {
        "first": dates[0],
        "last": dates[-1],
        "periods": summary,
        "monthly": stability,
        "predec_candidate_grid": train_grid,
        "retrospective_gate": gate,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", help="Optional path for the JSON result; default is stdout."
    )
    args = parser.parse_args()
    rows = load()
    with threadpool_limits(limits=1):
        phases = {p: run_phase(rows, p) for p in PHASES}
    report = json.dumps(
        {
            "sources": "local Dec 5 chart snapshot + Dec 18 input, filtered to 2026 results",
            "primary_metrics_and_minimum_gain": BARRIER,
            "phases": phases,
        },
        indent=2,
        allow_nan=False,
    )
    if args.output:
        with open(args.output, "w", encoding="utf8") as out:
            out.write(report + "\n")
    else:
        print(report)


if __name__ == "__main__":
    main()
