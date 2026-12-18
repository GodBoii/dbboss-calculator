"""Close-only 2026 replay with a factorial comparison of same-day inputs."""

import argparse
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from research.dp_2026.transfer import CHECK, START, base, context, load
from research.dp_joint_v2.experiment import TIMES
from research.dp_joint_v3.direct import labels

R, S, T = base.REP, base.SINGLE, base.SUM
D = np.eye(10)
GROUPS = ["".join(g) for k in range(4) for g in combinations("PSE", k)]


def earlier(frame, links):
    """Summarize the available other-market results for each Close."""
    ids = np.array(
        [
            2 * list(TIMES).index(m) + int(s == "Close")
            for m, s in zip(frame.market, frame.side)
        ]
    )
    panels = frame.panel.to_numpy()
    present = np.array([[int(d in p) for d in "0123456789"] for p in panels])
    sums = D[[sum(map(int, p)) % 10 for p in panels]]
    data = np.column_stack([present, sums, labels(frame)])
    result = np.zeros_like(data)
    for day in frame.groupby("date").indices.values():
        result[day] = np.abs(links[day][:, ids[day]]) @ data[day]
    return np.split(result[1::2], 3, axis=1)


def roles(a):
    return [a[:, R], a[:, S]]


def build(rows, delay):
    if not rows or any(not d.startswith("2026-") for d, _, _, _ in rows):
        raise ValueError("Expected 2026 history only")
    frame, x = base.features(rows)
    cluster, links, role = context(frame, delay)
    seen, prior_sum, prior_dp = earlier(frame, links)
    close = frame.iloc[1::2].reset_index(drop=True)
    op = frame.panel.to_numpy()[::2]
    close["open"] = op
    total = np.array([sum(map(int, p)) for p in op])
    s = total % 10
    close["sutta"] = s
    close["earlier"] = cluster[1::2, 0].astype(int)
    close["earlier_dp"] = cluster[1::2, 1].astype(int)
    counts = np.array([[p.count(d) for d in "0123456789"] for p in op])

    def match(a, b):
        return (a * b).sum(axis=1)

    # Always include market, weekday, and earlier dates' Close history.
    schedule = pd.get_dummies(close[["market", "weekday"]].astype(str), dtype=float)
    timing = {
        "": [schedule, close[["last", "short", "long"]]],
        "P": [
            close.open_dp,
            (counts == 3).any(axis=1),
            counts * 0.3,
            (counts == 2) * 0.3,
            pd.get_dummies(op, dtype=float) * 0.25,
        ],
        "S": [D[s], s % 2, s >= 5],
        "E": [cluster[1::2], links[1::2] * 0.1],
        "PS": [match(counts, D[s]), close.open_dp.to_numpy()[:, None] * D[s]],
        "PE": [
            np.log1p(match(counts, seen)),
            np.log1p(match(counts, prior_dp)),
            close.open_dp * cluster[1::2, 2],
        ],
        "SE": [np.log1p(match(D[s], prior_sum)), np.log1p(match(D[s], prior_dp))],
    }
    # Remove all same-day fields from the control. Historical features end yesterday.
    patta = role[1::2]
    common = counts > 0
    rank = {
        "": [x[1::2][:, :, [*range(8), 11, 12, 13]]],
        "P": [
            np.stack(
                [*roles(common), common[:, R] * common[:, S], *roles(counts == 2)],
                axis=2,
            ),
            patta[:, :, 4:],
        ],
        "S": [np.stack([*roles(D[s]), *roles(D[(s + 5) % 10]), D[s][:, T]], axis=2)],
        "E": [
            np.stack(
                [
                    *roles(np.log1p(seen)),
                    *roles(np.log1p(prior_sum)),
                    np.log1p(prior_sum[:, T]),
                ],
                axis=2,
            ),
            np.log1p(patta[:, :, :4]),
        ],
        "PS": [np.stack(roles(common * D[s]), axis=2)],
        "PE": [np.stack(roles(common * np.log1p(prior_dp)), axis=2)],
        "SE": [np.stack(roles(D[s] * np.log1p(seen)), axis=2)],
    }
    return close, timing, rank


def combine(fields, group, axis):
    arrays = [
        a for key, block in fields.items() if set(key) <= set(group) for a in block
    ]
    return np.column_stack(arrays) if axis == 1 else np.concatenate(arrays, axis=2)


def run(rows, delay):
    frame, timing, rank = build(rows, delay)
    y = frame.target.to_numpy()
    results = {}
    for group in GROUPS:
        f = combine(timing, group, 1)
        x = combine(rank, group, 2)
        scores = []
        for month in range(4, 13):
            prefix = f"2026-{month:02d}"
            train = (frame.date < prefix).to_numpy()
            test = frame.date.str.startswith(prefix).to_numpy()
            fit = train & (y >= 0)
            model = LogisticRegression(C=0.08, solver="newton-cholesky")
            p = model.fit(f[train], y[train] >= 0).predict_proba(f[test])[:, 1]
            w = base.fit_ranker(x[fit], y[fit])
            q = softmax(x[test] @ w, axis=1) @ base.MEMBER
            scores.append((p, q))
        results[group] = (
            np.concatenate([a for a, _ in scores]),
            np.vstack([b for _, b in scores]),
        )
    return frame[frame.date >= START].reset_index(drop=True), results


def measure(frame, models, locked=None):
    y = labels(frame)
    dp = y.sum(axis=1) / 2
    check = (frame.date >= CHECK).to_numpy()
    prior = ~check

    def hit(q):
        return y[np.arange(len(y)), q.argmax(axis=1)]

    if locked is None:
        timing = min(
            models, key=lambda k: np.mean((models[k][0][prior] - dp[prior]) ** 2)
        )
        digit = max(models, key=lambda k: hit(models[k][1])[prior].sum())
        locked = (timing, digit)
    print(
        "timing / digit",
        locked,
        "validation / test",
        prior.sum(),
        check.sum(),
        "DP",
        dp[check].sum(),
    )
    p, q = models[locked[0]][0], models[locked[1]][1]
    test = frame[check].copy()
    # Secondary exploration only. Keep these out of the original model selection.
    for feature in ("P", "S", "E"):
        subset = [v for k, v in models.items() if feature in k]
        pooled_p = np.mean([v[0] for v in subset], axis=0)
        pooled_q = np.mean([v[1] for v in subset], axis=0)
        print(
            "Exploratory pool",
            feature,
            int(hit(pooled_q)[prior].sum()),
            int(hit(pooled_q)[check].sum()),
            round(np.mean((pooled_p[check] - dp[check]) ** 2), 6),
        )
    for k, (a, b) in {**models, "selected": (p, q)}.items():
        h = hit(b)
        loss = (a - dp) ** 2
        joint = ((a[:, None] * b - y) ** 2).mean(axis=1)
        if k:
            test[k + "_digit"] = b[check].argmax(axis=1)
            test[k + "_dp"] = a[check]
        print(
            k or "history",
            round(loss[prior].mean(), 6),
            int(h[prior].sum()),
            round(loss[check].mean(), 6),
            int(h[check].sum()),
            round(joint[check].mean(), 7),
        )
    for name, (a, b) in [("history", models[""]), ("selected", (p, q))]:
        test[name + "_dp"] = a[check]
        test[name + "_digit"] = b[check].argmax(axis=1)
        test[name + "_joint"] = a[check] * b[check].max(axis=1)
        test[name + "_hit"] = hit(b)[check].astype(int)
        for cutoff in (0.30, 0.35):
            mask = check & (a >= cutoff)
            print(name, cutoff, mask.sum(), dp[mask].sum(), hit(b)[mask].sum())
    print("gain CI", base.interval(test, test.selected_hit - test.history_hit))
    print(
        "timing CI",
        base.interval(
            test, (p[check] - dp[check]) ** 2 - (models[""][0][check] - dp[check]) ** 2
        ),
    )
    print(
        test.groupby(test.date.str[:7]).agg(
            {"selected_hit": "sum", "history_hit": "sum", "date": "size"}
        )
    )
    print(test.groupby("open_dp").target.agg(["size", lambda a: (a >= 0).sum()]))
    return locked, test


def main(output: Path | None):
    rows = load()
    locked, test = measure(*run(rows, 30))
    _, slow = measure(*run(rows, 60), locked)
    if output:
        test["delayed_digit"] = slow.selected_digit
        test["delayed_dp"] = slow.selected_dp
        test.drop(columns=["target"]).to_csv(output, index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    with threadpool_limits(limits=1):
        main(parser.parse_args().output)
