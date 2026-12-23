"""Calendar-alignment tests on paired markets, preserving whole dates."""
import json
import sys
from datetime import date, timedelta

import numpy as np

from score import load


def residuals(rows):
    first, last = [date.fromisoformat(r["day"]) for r in (rows[0], rows[-1])]
    start = first + timedelta(days=(-first.weekday()) % 7)
    n = ((last - start).days + 1) // 7 * 7
    dates = [start + timedelta(days=i) for i in range(n)]
    ids = {m: i for i, m in enumerate(sorted({r["market"] for r in rows}))}
    # Last two channels count eligible observations for the pair denominators.
    data = np.zeros((n, len(ids), 4))
    for r in rows:
        i = (date.fromisoformat(r["day"]) - start).days
        if 0 <= i < n:
            for s, t in enumerate(r["outcomes"]):
                if t != 1:
                    data[i, ids[r["market"]], s] = (t == 2) - r["features"][s][0]
                    data[i, ids[r["market"]], s+2] = 1
    return dates, data


def products(prefix, cuts, width):
    left = prefix[:, cuts] - prefix[:, cuts-width]
    right = prefix[:, cuts+width] - prefix[:, cuts]
    totals = (left * right).sum(axis=(1, 2))
    return totals[:, :2] / totals[:, 2:], totals[:, 2:]


def cumulative(data):
    zero = np.zeros_like(data[:, :1])
    return np.concatenate([zero, np.cumsum(data, axis=1)], axis=1)


def shuffled(rng, n_weeks, monthly, batch):
    order = np.empty((batch, n_weeks, 7), dtype=int)
    for start in range(0, n_weeks, 13):
        size = min(n_weeks - start, 13)
        keys = rng.random((batch, size, 1 if monthly else 7))
        order[:, start:start+size] = start + keys.argsort(axis=1)
    return (order * 7 + np.arange(7)).reshape(batch, -1)


def test_alignment(dates, data, monthly, repeats=4999):
    width = 14 if monthly else 3
    labels = [1, 15] if monthly else list(range(7))
    main, control = (1, 15) if monthly else (0, 3)
    cuts = {k: np.array([i for i, d in enumerate(dates)
                        if width <= i <= len(dates)-width and
                        (d.day if monthly else d.weekday()) == k]) for k in labels}
    original = cumulative(data[None])

    def contrast(prefix, groups):
        return products(prefix, groups[control], width)[0] - products(prefix, groups[main], width)[0]

    observed = contrast(original, cuts)[0]
    rng = np.random.default_rng(914)
    simulations = []
    for i in range(0, repeats, 32):
        order = shuffled(rng, len(dates)//7, monthly, min(32, repeats-i))
        simulations.append(contrast(cumulative(data[order]), cuts))
    null = np.vstack(simulations)
    tails = np.minimum((null >= observed).sum(0), (null <= observed).sum(0))
    p = np.minimum(1., 2 * (1 + tails) / (1 + repeats))
    halves = []
    for second in [False, True]:
        groups = {k: v[(v >= len(dates)//2) == second] for k, v in cuts.items()}
        halves.append(contrast(original, groups)[0].tolist())
    detail = {}
    for k, idx in cuts.items():
        values, counts = products(original, idx, width)
        detail[k] = dict(windows=len(idx), pairs=counts[0].tolist(), product=values[0].tolist())
    return dict(contrast=observed.tolist(), halves=halves, referenceMean=null.mean(0).tolist(),
                reference95=np.quantile(null, [.025, .975], axis=0).tolist(),
                p=p.tolist(), adjusted=np.minimum(1., 4*p).tolist(), details=detail)


if __name__ == "__main__":
    dates, data = residuals(load(sys.argv[1:]))
    print(json.dumps(dict(first=str(dates[0]), last=str(dates[-1]), order=["Open", "Close"],
                          weekly=test_alignment(dates, data, False),
                          monthly=test_alignment(dates, data, True)), indent=2, allow_nan=False))
