"""Close-only search over five input families. Fit on 2026 history only."""

import argparse
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from research.dp_2026.close import CHECK, START, R, S, T, base, build, combine, load

GROUPS = ["".join(g) for n in range(6) for g in combinations("PSEHT", n)]


def history(frame):
    """Build recency and transition features with updates deferred until date end."""
    n = len(frame)
    recent = np.empty((n, 90, 8), dtype=np.float32)
    trans = np.empty((n, 90, 8), dtype=np.float32)
    rates = np.empty((n, 6))
    shape = np.empty((n, 8))
    last = np.full(90, -1)
    by_slot = defaultdict(list)
    counts = defaultdict(lambda: np.zeros(90))
    totals = defaultdict(int)
    decay = np.zeros((2, 90))
    for day, idx in enumerate(frame.groupby("date").indices.values()):
        decay *= np.exp2(-1 / np.array([[7], [35]]))
        pending = []
        for i in idx:
            m = frame.market.iat[i]
            p = frame.open.iat[i]
            s = frame.sutta.iat[i]
            d = np.array(list(map(int, p)))
            prev = by_slot[m]
            keys = [
                ("panel", p),
                ("sum", s),
                ("type", frame.open_dp.iat[i]),
                ("market", m),
            ]
            exact, sums, kind, local = [counts[k] for k in keys]

            def rate(k):
                return (counts[k].sum() + 5) / (totals[k] + 20)

            flags = np.array(prev[-28:]) >= 0
            gap = next(
                (j for j, t in enumerate(reversed(prev[-28:])) if t >= 0), len(flags)
            )
            rates[i] = [
                gap / 10,
                (flags[-3:].sum() + 1) / (len(flags[-3:]) + 4),
                (flags.sum() + 3) / (len(flags) + 12),
                rate(keys[3]),
                rate(("weekday", frame.weekday.iat[i])),
                rate(("all",)),
            ]
            shape[i] = [rate(k) for k in keys[:3]] + [
                np.ptp(d) / 9,
                d.sum() / 27,
                (d % 2).mean(),
                (d >= 5).mean(),
                int(s in d),
            ]

            def marginal(c, index):
                return np.log1p(np.bincount(index, weights=c, minlength=10)[index])

            recent[i] = np.stack(
                [
                    np.log1p(decay[0]),
                    np.log1p(decay[1]),
                    np.log1p(np.where(last < 0, 90, np.minimum(day - last, 90))),
                    marginal(local, R),
                    marginal(local, S),
                    marginal(local, T),
                    local + local[REVERSE],
                    np.isin(np.arange(90), prev[-7:]),
                ],
                axis=1,
            )
            offsets = counts[("offset",)]
            trans[i] = np.stack(
                [
                    np.log1p(exact),
                    np.log1p(sums),
                    np.log1p(kind),
                    marginal(sums, R),
                    marginal(sums, S),
                    marginal(sums, T),
                    np.log1p(offsets[(R - s) % 10]),
                    np.log1p(offsets[10 + (S - s) % 10]),
                ],
                axis=1,
            )
            pending.append(
                (
                    m,
                    keys + [("weekday", frame.weekday.iat[i]), ("all",)],
                    s,
                    frame.target.iat[i],
                )
            )
        for m, keys, s, target in pending:
            by_slot[m].append(target)
            for k in keys:
                totals[k] += 1
                if target >= 0:
                    counts[k][target] += 1
            if target >= 0:
                last[target] = day
                decay[:, target] += 1
                counts[("offset",)][(R[target] - s) % 10] += 1
                counts[("offset",)][10 + (S[target] - s) % 10] += 1
    return rates, shape, recent, trans


REVERSE = np.array([np.flatnonzero((R == s) & (S == r)).item() for r, s in zip(R, S)])


def predict(frame, timing, rank, groups=GROUPS):
    y = frame.target.to_numpy()
    output = {}
    for group in groups:
        f = combine(timing, group, 1)
        x = combine(rank, group, 2)
        all_p = []
        all_q = []
        for month in range(4, 13):
            prefix = f"2026-{month:02d}"
            train = (frame.date < prefix).to_numpy()
            test = frame.date.str.startswith(prefix).to_numpy()
            valid = train & (y >= 0)
            model = LogisticRegression(C=0.08, solver="newton-cholesky")
            model.fit(f[train], y[train] >= 0)
            all_p.append(model.predict_proba(f[test])[:, 1])
            w = base.fit_ranker(x[valid], y[valid])
            all_q.append(softmax(x[test] @ w, axis=1))
        output[group or "history"] = (np.concatenate(all_p), np.vstack(all_q))
    return output


def panel_shape(frame):
    """Candidate structure and digit relationships to the declared Open."""
    gap = np.minimum(abs(R - S), 10 - abs(R - S))
    static = np.column_stack(
        [
            np.eye(10)[R],
            np.eye(10)[S],
            np.eye(10)[T],
            np.eye(6)[gap],
            R % 2 == S % 2,
            (R == T) | (S == T),
            R > S,
        ]
    )
    op = np.array([list(map(int, p)) for p in frame.open])
    s = frame.sutta.to_numpy()
    relative = np.stack(
        [np.any(op[:, :, None] == ((a + 5) % 10), axis=1) for a in (R, S)]
        + [((s[:, None] - a) % 5) == 0 for a in (R, S, T)],
        axis=2,
    )
    return np.concatenate(
        [np.broadcast_to(static, (len(frame), *static.shape)), relative], axis=2
    ).astype(np.float32)


def secondary(frame, timing, rank):
    """Exploratory shape and shrinkage tests, outside the initial factorial search."""
    target = frame.target.to_numpy()
    extra = panel_shape(frame)
    f = combine(timing, "PEHT", 1)
    simple = np.column_stack(
        [pd.get_dummies(frame[["market", "weekday"]].astype(str)), frame.open_dp]
    )
    out = {}
    for month in range(4, 13):
        prefix = f"2026-{month:02d}"
        train = (frame.date < prefix).to_numpy()
        test = frame.date.str.startswith(prefix).to_numpy()
        valid = train & (target >= 0)
        y = target[train] >= 0
        a = (
            LogisticRegression(C=0.1, max_iter=500)
            .fit(simple[train], y)
            .predict_proba(simple[test])[:, 1]
        )
        b = (
            HistGradientBoostingClassifier(
                max_leaf_nodes=4,
                max_iter=40,
                learning_rate=0.05,
                min_samples_leaf=80,
                early_stopping=False,
                random_state=42,
            )
            .fit(f[train], y)
            .predict_proba(f[test])[:, 1]
        )
        for group in ("E", "PSE", "PSEHT"):
            for scale in (0.25, 1.0):
                name = f"shape-{group}-{scale}"
                x = np.concatenate([combine(rank, group, 2), extra], axis=2) * scale
                w = base.fit_ranker(x[valid], target[valid])
                q = softmax(x[test] @ w, axis=1)
                p = {"E": a, "PSE": b, "PSEHT": (a + b) / 2}[group]
                out.setdefault(name, []).append((p, q))
    return {
        name: (np.concatenate([a for a, _ in parts]), np.vstack([b for _, b in parts]))
        for name, parts in out.items()
    }


def scores(y, p, q):
    dp = y >= 0
    truth = base.MEMBER[y] * dp[:, None]
    digit = (q @ base.MEMBER).argmax(axis=1)
    order = np.argsort(-q, axis=1, kind="stable")
    result = {
        "timing": (p - dp) ** 2,
        "digit": truth[np.arange(len(y)), digit],
        "loss": -np.log(q[np.arange(len(y)), y]),
    }
    for k in (1, 5, 10, 18, 30):
        result[f"top{k}"] = (order[:, :k] == y[:, None]).any(axis=1).astype(float)
    return pd.DataFrame(result)


def summary(metrics, mask, dp):
    return {
        k: (
            v[mask & dp].mean()
            if k == "loss"
            else v[mask].mean()
            if k == "timing"
            else int(v[mask].sum())
        )
        for k, v in metrics.items()
    }


def compare(frame, models, output):
    y = frame.target.to_numpy()
    dp = y >= 0
    check = (frame.date >= CHECK).to_numpy()
    ref_p, ref_q = models["P"][0], models["E"][1]
    models["previous"] = (ref_p, ref_q)
    table = {k: scores(y, *v) for k, v in models.items()}
    early = pd.DataFrame({k: summary(v, ~check, dp) for k, v in table.items()}).T
    late = pd.DataFrame({k: summary(v, check, dp) for k, v in table.items()}).T
    print(
        "validation and test",
        sum(~check),
        sum(dp & ~check),
        sum(check),
        sum(dp & check),
    )
    # Choose by proper scores. A secondary rank-only comparison targets Top 10.
    best_p = early.timing.idxmin()
    best_q = early.loss.idxmin()
    top = early.top10.idxmax()
    digit = early.digit.idxmax()
    shortlist = early.drop(index="previous").loss.nsmallest(5).index
    mean_q = np.mean([models[k][1] for k in shortlist], axis=0)
    print(
        "timing,rank,top10,digit,shortlist", best_p, best_q, top, digit, list(shortlist)
    )
    p = models[best_p][0]
    q = models[best_q][1]
    for k, b in [("selected", q), ("blend", mean_q)]:
        table[k] = scores(y, p, b)
        early.loc[k] = summary(table[k], ~check, dp)
        late.loc[k] = summary(table[k], check, dp)
    names = list(
        dict.fromkeys(
            ["previous", "history", best_p, best_q, top, digit, "selected", "blend"]
        )
    )
    print(early.loc[names].to_string(), late.loc[names].to_string(), sep="\n")
    for name in ["selected", "blend", top]:
        diff = table[name] - table["previous"]
        print(name)
        for col in ["timing", "loss", "digit", "top1", "top10", "top30"]:
            mask = check & dp if col == "loss" else check
            print(col, base.interval(frame[mask], diff.loc[mask, col]))
        print(
            table[name][check]
            .groupby(frame.date.str[:7])[["digit", "top1", "top10", "top30"]]
            .sum()
        )
    print(
        "previous",
        table["previous"][check]
        .groupby(frame.date.str[:7])[["digit", "top1", "top10", "top30"]]
        .sum(),
    )
    if output:
        early.add_prefix("validation_").join(late.add_prefix("evaluation_")).to_csv(
            output, index_label="inputs"
        )
        data = frame.loc[check, ["date", "market", "open", "sutta", "panel"]].copy()
        for key, a, b in [
            ("previous", ref_p, ref_q),
            ("selected", p, q),
            ("blend", p, mean_q),
        ]:
            data[key + "_dp"] = a[check]
            data[key + "_digit"] = (b[check] @ base.MEMBER).argmax(axis=1)
            data[key + "_panels"] = [
                " ".join(np.array(base.PANELS)[idx])
                for idx in np.argsort(-b[check], axis=1, kind="stable")[:, :30]
            ]
        data.to_csv(output.with_suffix(".draws.csv"), index=False)


def main(output: Path | None, delay: int, explore: bool):
    frame, timing, rank = build(load(), delay)
    rates, shape, recent, trans = history(frame)
    timing.update(H=[rates], T=[shape])
    rank.update(H=[recent], T=[trans])
    if explore:
        models = secondary(frame, timing, rank)
        models.update(predict(frame, timing, rank, ("", "P", "E")))
    else:
        models = predict(frame, timing, rank)
    compare(frame[frame.date >= START].reset_index(drop=True), models, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--delay", type=int, default=30)
    parser.add_argument("--explore", action="store_true")
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        main(args.output, args.delay, args.explore)
