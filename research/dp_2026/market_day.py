"""2026 Close-only rolling market and weekday comparisons."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from research.dp_2026.patte import R, S, T, base, build, combine, load, panel_shape

WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def slices(frame):
    m = frame.market
    w = frame.weekday.astype(str)
    o = frame.open_dp.astype(str)
    return {
        "market": m,
        "weekday": w,
        "cell": m + "/" + w,
        "market_open": m + "/" + o,
        "weekday_open": w + "/" + o,
        "cell_open": m + "/" + w + "/" + o,
    }


def initial(frame):
    """Daily expanding pooled Close counts for January, uniform panel prior."""
    p = np.zeros(len(frame))
    q = np.zeros((len(frame), 90))
    counts = np.ones(90)
    n = hits = 0
    for idx in frame.groupby("date").indices.values():
        p[idx] = (hits + 5) / (n + 20)
        q[idx] = counts / counts.sum()
        y = frame.target.to_numpy()[idx]
        counts += np.bincount(y[y >= 0], minlength=90)
        hits += sum(y >= 0)
        n += len(y)
    return p, q


def predict(frame, timing, rank):
    target = frame.target.to_numpy()
    f = combine(timing, "P", 1)
    x = np.concatenate([combine(rank, "PSE", 2), panel_shape(frame)], axis=2)
    p, q = initial(frame)
    rates = {"base": p}
    keys = slices(frame)
    blocks = {k: pd.get_dummies(v, dtype=float).to_numpy() for k, v in keys.items()}
    blocks["all"] = np.column_stack(list(blocks.values())) * 0.5
    for k in blocks:
        rates[k] = p.copy()
    for month in range(2, 13):
        prefix = f"2026-{month:02d}"
        prior = (frame.date < prefix).to_numpy()
        test = frame.date.str.startswith(prefix).to_numpy()
        valid = prior & (target >= 0)
        weights = base.fit_ranker(x[valid], target[valid])
        q[test] = softmax(x[test] @ weights, axis=1)
        for k, values in rates.items():
            design = f if k == "base" else np.column_stack([f, blocks[k]])
            model = LogisticRegression(C=0.08, solver="newton-cholesky")
            model.fit(design[prior], target[prior] >= 0)
            values[test] = model.predict_proba(design[test])[:, 1]
    return rates, q


def adjustments(frame, q, keys):
    """Compare each local panel count with expected count under past forecasts."""
    observed = np.zeros_like(q)
    y = frame.target.to_numpy()
    valid = y >= 0
    observed[valid, y[valid]] = 1
    by_key = {}
    for k, key in keys.items():
        ids, groups = pd.factorize(key)
        obs = np.zeros((len(groups), 90))
        exp = np.zeros_like(obs)
        delta = np.zeros_like(q)
        for idx in frame.groupby("date").indices.values():
            g = ids[idx]

            # Partial pooling of panel frequencies and repeated/single/sum counts.
            def contrast(a, b, prior):
                return np.log((a + prior) / (b + prior))

            value = contrast(obs[g], exp[g], 4)
            for role in (R, S, T):
                basis = np.eye(10)[role]
                value += contrast(obs[g] @ basis, exp[g] @ basis, 20)[:, role]
            delta[idx] = value
            np.add.at(obs, g, observed[idx])
            np.add.at(exp, g, q[idx] * valid[idx, None])
        by_key[k] = delta
    by_key["all"] = np.mean(list(by_key.values()), axis=0)
    by_key["market_weekday"] = (by_key["market"] + by_key["weekday"]) / 2
    return by_key


def rankers(frame, q):
    result = {"base": q}
    for k, v in adjustments(frame, q, slices(frame)).items():
        for multiplier in (-0.25, 0.25, 1):
            result[f"{k}_{multiplier}"] = softmax(np.log(q) + multiplier * v, axis=1)
    return result


def top18(q):
    return np.argsort(-q, axis=1, kind="stable")[:, :18]


def select(frame, models, timing):
    """Pick using past months only, lock the choice from October onward."""
    y = frame.target.to_numpy()
    losses = {}
    for k, a in models.items():
        losses[k] = (
            (a - (y >= 0)) ** 2
            if timing
            else -(top18(a) == y[:, None]).any(axis=1).astype(float)
        )
    output = models["base"].copy()
    choices = []
    for month in range(4, 13):
        prefix = f"2026-{month:02d}"
        prior = (frame.date < min(prefix, "2026-10")).to_numpy()
        if month >= 10:
            prior = prior & (frame.date >= "2026-04").to_numpy()
        winner = min(losses, key=lambda k: losses[k][prior].mean())
        test = frame.date.str.startswith(prefix).to_numpy()
        output[test] = models[winner][test]
        choices.append(winner)
    return output, choices


def report(frame, rates, ranks, output):
    p, rule = select(frame, rates, True)
    q, method = select(frame, ranks, False)
    print("April to December", rule, method)
    y = frame.target.to_numpy()
    dp = y >= 0
    data = frame[["date", "market", "weekday", "open", "sutta", "panel"]].copy()
    data["weekday"] = data.weekday.map(dict(enumerate(WEEK)))
    data["dp"] = dp.astype(int)
    for name, a, b in [
        ("base", rates["base"], ranks["base"]),
        ("new", p, q),
        ("exploratory", rates["weekday"], ranks["market_open_-0.25"]),
    ]:
        picks = top18(b)
        data[name + "_p"] = a
        data[name + "_error"] = (a - dp) ** 2
        data[name + "_hit"] = (picks == y[:, None]).any(axis=1).astype(int)
        data[name + "_18"] = [" ".join(row) for row in np.array(base.PANELS)[picks]]
    reports = []
    fixed = []
    matches = {key: (top18(b) == y[:, None]).any(axis=1) for key, b in ranks.items()}
    for label, start, end in [
        ("YTD", "01", "13"),
        ("January", "01", "02"),
        ("Feb-Sep", "02", "10"),
        ("Apr-Sep", "04", "10"),
        ("Oct-Dec", "10", "13"),
        ("Dec", "12", "13"),
    ]:
        part = data[(data.date >= "2026-" + start) & (data.date < "2026-" + end)]
        for kind, candidates in [("timing", rates), ("panels", matches)]:
            for key, values in candidates.items():
                vals = values[part.index]
                row = {
                    "window": label,
                    "type": kind,
                    "candidate": key,
                    "draws": len(part),
                    "dps": part.dp.sum(),
                }
                if kind == "timing":
                    row["brier"] = np.mean((vals - part.dp.to_numpy()) ** 2)
                else:
                    row["hits"] = vals.sum()
                    row["coverage"] = (
                        vals.sum() / part.dp.sum() if part.dp.sum() else np.nan
                    )
                fixed.append(row)
        print(
            label,
            len(part),
            part.dp.sum(),
            part.base_hit.sum(),
            part.new_hit.sum(),
            part.base_error.mean(),
            part.new_error.mean(),
            base.interval(part, part.new_hit - part.base_hit),
            base.interval(part, part.new_error - part.base_error),
        )
        print(
            "Exploratory change intervals",
            base.interval(part, part.exploratory_hit - part.base_hit),
            base.interval(part, part.exploratory_error - part.base_error),
        )
        for group, key in [
            ("overall", pd.Series("all", index=part.index)),
            ("market", part.market),
            ("weekday", part.weekday),
            ("market_day", part.market + "/" + part.weekday),
            ("month", part.date.str[:7]),
        ]:
            summary = part.groupby(key).agg(
                draws=("date", "size"),
                dps=("dp", "sum"),
                baseline=("base_hit", "sum"),
                hits=("new_hit", "sum"),
                baseline_brier=("base_error", "mean"),
                brier=("new_error", "mean"),
                estimated_dp=("new_p", "mean"),
                exploratory_hits=("exploratory_hit", "sum"),
                exploratory_brier=("exploratory_error", "mean"),
            )
            summary["dp_rate"] = summary.dps / summary.draws
            summary["coverage"] = summary.hits / summary.dps.replace(0, np.nan)
            summary["exploratory_coverage"] = (
                summary.exploratory_hits / summary.dps.replace(0, np.nan)
            )
            summary["baseline_coverage"] = summary.baseline / summary.dps.replace(
                0, np.nan
            )
            summary["baseline_joint_rate"] = summary.baseline / summary.draws
            summary["joint_rate"] = summary.hits / summary.draws
            summary["group"] = group
            summary["window"] = label
            reports.append(summary.rename_axis("name").reset_index())
    if output:
        pd.concat(reports).to_csv(output, index=False)
        data.to_csv(output.with_suffix(".draws.csv"), index=False)
        pd.DataFrame(fixed).to_csv(output.with_suffix(".fixed.csv"), index=False)


def main(output: Path | None):
    frame, timing, rank = build(load(), 30)
    rates, q = predict(frame, timing, rank)
    report(frame, rates, rankers(frame, q), output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    with threadpool_limits(limits=1):
        main(parser.parse_args().output)
