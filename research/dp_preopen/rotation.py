"""Exploratory start-day sensitivity and Thursday feature ablations."""
import json
import sys
from calendar import day_name
from datetime import date

import numpy as np
from threadpoolctl import threadpool_limits

from cadence import context, predict
from score import gains, load, metrics


def compare(rows, features, side):
    valid = np.array([r["outcomes"][side] != 1 for r in rows])
    data = [r for r, ok in zip(rows, valid) if ok]
    days = np.array([r["day"] for r in data])
    market = np.array([r["market"] for r in data])
    y = np.array([int(r["outcomes"][side] == 2) for r in data])
    p = np.array([r["features"][side][0] for r in data])
    month = np.array([d[:7] for d in days])
    sunday = np.array([date.fromisoformat(d).weekday() == 6 for d in days])[:, None]
    x = {k: v[valid] for k, v in features.items()}
    # Keep the existing mixture's required inputs and add the five other weekly anchors.
    x["week"], x["thursday"] = x.pop(0), x.pop(3)
    th = x["thursday"]
    for name, cols in {"current": [0, 1, 2, 3], "previous": [4, 5, 6, 7],
                       "own": [0, 1, 4, 5], "peers": [2, 3, 6, 7],
                       "sameSide": [side, side+2, side+4, side+6],
                       "otherSide": [1-side, 3-side, 5-side, 7-side]}.items():
        x[name] = th[:, cols]
    models = predict(month, sunday, x, y, p)
    weekly = {day_name[i]: models[k] for i, k in enumerate(["week", 1, 2, "thursday", 4, 5, 6])}
    weekly["equalAverage"] = np.mean(list(weekly.values()), axis=0)
    for k in ["current", "previous", "own", "peers", "sameSide", "otherSide", "sunday", "production"]:
        weekly[k] = models[k]
    result = {}
    for label, start, end in [("selection", "2026-05", "2026-07"), ("audit", "2026-08", "2026-11"),
                              ("december", "2026-12", "2026-12")]:
        mask = (month >= start) & (month <= end)
        scores = {k: metrics(days[mask], y[mask], q[mask]) for k, q in weekly.items()}
        # A quota would predict below-baseline DP after a prior excess, and vice versa.
        groups = {}
        for period, col in [("current", side), ("previous", side+4)]:
            for direction, subset in [("above", th[:, col] > 0), ("below", th[:, col] < 0)]:
                idx = mask & subset
                groups[period+direction] = dict(n=int(idx.sum()), observed=float(y[idx].mean()),
                                               expected=float(p[idx].mean()))
        result[label] = dict(scores=scores, groups=groups)
        if label == "audit":
            result["averageAudit"] = gains(days[mask], market[mask], y[mask], p[mask],
                                           weekly["equalAverage"][mask])
    return result


if __name__ == "__main__":
    rows = load(sys.argv[1:])
    features = context(rows, [*range(7), "month", "rolling"])
    with threadpool_limits(limits=1):
        print(json.dumps({s: compare(rows, features, i) for i, s in enumerate(["Open", "Close"])},
                         indent=2, allow_nan=False))
