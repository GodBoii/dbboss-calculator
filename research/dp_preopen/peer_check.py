"""Post-hoc Close check. Does cross-market history add to a Sunday correction?"""
import json
import sys
from datetime import date

import numpy as np
from threadpoolctl import threadpool_limits

from cadence import context
from score import gains, load, metrics, ridge


def block_check(days, y, ref, candidate):
    """Keep contiguous weeks together because adjacent features reuse outcomes."""
    weeks = np.array([date.fromisoformat(d).toordinal() for d in days])
    weeks = (weeks-1)//7
    _, group = np.unique(weeks, return_inverse=True)
    delta = (ref-y)**2 - (candidate-y)**2
    totals, counts = np.bincount(group.ravel(), weights=delta), np.bincount(group.ravel())
    n = len(counts)
    rng = np.random.default_rng(822)
    starts = rng.integers(0, n, size=(20000, (n+3)//4))
    draws = (starts[:, :, None] + np.arange(4)).reshape(len(starts), -1)[:, :n] % n
    scores = totals[draws].sum(1) / counts[draws].sum(1)
    return np.quantile(scores, [.0125, .9875]).tolist()


def check(rows):
    valid = np.array([r["outcomes"][1] != 1 for r in rows])
    features = context(rows, range(7))
    data = [r for r, ok in zip(rows, valid) if ok]
    days = np.array([r["day"] for r in data])
    month = np.array([d[:7] for d in days])
    markets = np.array([r["market"] for r in data])
    sunday = np.array([date.fromisoformat(d).weekday() == 6 for d in days])[:, None]
    p = np.array([r["features"][1][0] for r in data])
    y = np.array([int(r["outcomes"][1] == 2) for r in data])
    control = np.full(len(p), np.nan)
    forecasts = np.full((7, len(p)), np.nan)
    for m in np.unique(month[month >= "2026-05"]):
        train, test = month < m, month == m
        control[test] = ridge(y, p, sunday, 30, train, test)
        for k, values in features.items():
            peers = values[valid][:, [2, 3, 6, 7]]
            z = (peers-peers[train].mean(0)) / np.maximum(peers[train].std(0), 1e-6)
            x = np.column_stack([sunday, np.clip(z, -4, 4)])
            forecasts[k, test] = ridge(y, p, x, [30]+[2500]*4, train, test)
    result = {}
    for name, q in [("thursday", forecasts[3]), ("equalAverage", forecasts.mean(0))]:
        result[name] = {}
        for label, start, end in [("selection", "2026-05", "2026-07"),
                                  ("audit", "2026-08", "2026-11"), ("december", "2026-12", "2026-12")]:
            mask = (month >= start) & (month <= end)
            scores = {k: metrics(days[mask], y[mask], a[mask]) for k, a in
                      [("production", p), ("sunday", control), ("candidate", q)]}
            result[name][label] = scores
        mask = month >= "2026-05"
        for k, ref in [("production", p), ("sunday", control)]:
            result[name][k] = gains(days[mask], markets[mask], y[mask], ref[mask], q[mask])
            result[name][k]["fourWeekInterval"] = block_check(days[mask], y[mask], ref[mask], q[mask])
    return result


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        print(json.dumps(check(load(sys.argv[1:])), indent=2, allow_nan=False))
