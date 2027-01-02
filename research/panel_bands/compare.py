"""Compare exact hits on matched draws. Run after compare-bot-panels.cjs --bands."""

import itertools
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np

folder = Path(sys.argv[1])
rows = [
    line.strip().split(",")
    for line in (folder / "history.csv").read_text().splitlines()
]
ledger = [
    json.loads(line) for line in (folder / "scores.jsonl").read_text().splitlines()
]
extension = {
    tuple(line.split(",")[:2])
    for line in Path(__file__).with_name("extension.csv").read_text().splitlines()
}


def day(d):
    return (date.fromisoformat(d) - date(2023, 9, 1)).days


def run(kind, k):
    panels = [
        "".join(p)
        for p in itertools.combinations_with_replacement("1234567890", 3)
        if len(set(p)) == k
    ]
    ix = {p: i for i, p in enumerate(panels)}
    n = len(ix)
    markets = sorted({r[1] for r in rows if not r[1].startswith("Supreme")})
    events = []
    for d, m, o, c in rows:
        if m not in markets:
            continue
        for s, p in enumerate((o, c)):
            if p in ix:
                events.append((day(d), markets.index(m), s, ix[p], o if s else ""))
    t, m, s, y, op = map(np.array, zip(*events))
    counts = np.zeros((max(t) + 2, len(markets), 2, n), dtype=np.int16)
    # At index t the cumulative count ends yesterday, even for peer markets.
    counts[t + 1, m, s, y] = 1
    counts = np.cumsum(counts, axis=0, dtype=np.int16)
    pool = counts.sum(1)
    feats = {}

    def add(name, x):
        x = x.astype(np.float32)
        x -= x.mean(1, keepdims=True)
        feats[name] = x

    for w in (7, 30, 120, 365, 840):
        start = np.maximum(t - w, 0)
        local = counts[t, m] - counts[start, m]
        global_counts = pool[t] - pool[start]
        if w == 30:
            counts30 = local.sum(1)
            above_recent_mean = counts30 > counts30.mean(axis=1, keepdims=True) + 0.8
        add("local" + str(w), local.sum(1))
        add("side" + str(w), local[np.arange(len(t)), s])
        add("pool" + str(w), global_counts.sum(1))
        add("poolside" + str(w), global_counts[np.arange(len(t)), s])
    digits = np.array([[p.count(d) for d in "1234567890"] for p in panels], dtype="f")
    pairs = np.array(
        [
            [int(a in p and b in p) for a, b in itertools.combinations("1234567890", 2)]
            for p in panels
        ],
        dtype="f",
    )
    for key in ("local30", "local840", "pool840", "side840"):
        for name, f in [("digits", digits), ("pairs", pairs)]:
            add(key + name, feats[key] @ f @ f.T)
    shared = np.array([[len(set(p) & set(o)) for p in panels] for o in sorted(set(op))])
    shared = shared[np.unique(op, return_inverse=True)[1]]
    for j in range(1, k + 1):
        add("shared" + str(j), shared == j)
    add(
        "sameDigit",
        np.array([sum(map(int, p)) % 10 for p in panels])[None, :]
        == np.array([sum(map(int, o)) % 10 if o else -1 for o in op])[:, None],
    )
    train = (t >= day("2024-09-01")) & (t < day("2026-07-04"))
    X = np.stack(list(feats.values()), axis=-1)
    X /= np.maximum(1e-5, X[train].std(axis=(0, 1), dtype=np.float64))
    flat = X[train].reshape(-1, X.shape[-1])
    # Ridge regression on centered within-draw features and scaled one-hot targets.
    coef = np.linalg.solve(
        flat.T @ flat + np.eye(X.shape[-1]) * len(flat) * 0.02,
        n * X[train, y[train]].sum(0),
    )
    print("SP" if k == 3 else "DP", "training draws", train.sum())
    predictions = X @ coef
    pooled = feats["pool840"]
    local = feats["local840"]
    del X, flat
    data = [r for r in ledger if r["kind"] == kind]
    idx = {(a, b, c): i for i, (a, b, c) in enumerate(zip(t, m, s))}
    ids = [
        idx[day(r["date"]), markets.index(r["market"]), int(r["side"] == "close")]
        for r in data
    ]
    assert all(panels[y[i]] == r["actual"] for i, r in zip(ids, data))
    early = np.array([r["date"] < "2026-10-01" for r in data])
    forward = np.array([(r["date"], r["market"]) in extension for r in data])
    later = ~early & ~forward
    assert not (early & forward).any()
    assert len(set(ids)) == len(ids)
    for r in data:
        assert len(r["b"]) == n and set(r["b"]) == ix.keys()
        assert len(set(r["a"])) == 30 and set(r["a"]) <= ix.keys()
    wins = defaultdict(int)
    full = defaultdict(int)
    for r in itertools.compress(data, ~forward):
        full[r["market"], r["side"]] += bool(r["v1"]) - bool(r["v2"])
    for r in itertools.compress(data, early):
        wins[r["market"], r["side"]] += bool(r["v1"]) - bool(r["v2"])
    a = np.array([[p in r["a"] for p in panels] for r in data])
    b = np.array([[-r["b"].index(p) / n for p in panels] for r in data])
    route = np.array([wins[r["market"], r["side"]] > 0 for r in data])[:, None]
    # Re-select only on the original archive before comparing the extension.
    deployed = np.array([full[r["market"], r["side"]] > 0 for r in data])[:, None]
    base = b + np.where(forward[:, None], deployed, route) * a * 2
    pred = predictions[ids]

    def norm(x):
        return (x - x.mean(1, keepdims=True)) / x.std(1, keepdims=True)

    first = base.argsort().argsort() >= n - 30
    scores = {
        "route": base,
        "v2": b,
        "v1": b + 2 * a,
        "pool": pooled[ids],
        "local": local[ids],
        "fit": pred,
        "blend": norm(pred) + norm(b),
        "consensus": norm(pred) + norm(b) + norm(a),
        "tail": np.where(first, np.inf, pred),
    }
    overlap = shared[ids] >= 2
    recent = above_recent_mean[ids]
    for name, penalty in [
        ("overlap", overlap),
        ("recent", recent),
        ("both", overlap.astype(int) + recent),
    ]:
        scores[name] = b - penalty * 0.4
        scores[name + "tail"] = b - penalty * 0.4 + 2 * first
    if kind == "SP":
        # Keep the first set fixed, then test how far to demote each flag.
        flags = overlap.astype(int) + recent
        for places in [6, 12, 24, 36, 60, 90]:
            scores[f"both{places}tail"] = np.where(
                first, np.inf, b - flags * places / n
            )
    ranks = {}
    for key, x in scores.items():
        rank = (-x).argsort(kind="stable").argsort()[np.arange(len(data)), y[ids]]
        ranks[key] = rank
    for key, rank in ranks.items():
        if key.endswith("tail"):
            assert np.array_equal(rank < 30, ranks["route"] < 30)
    assert np.array_equal(ranks["v1"] < 30, [bool(r["v1"]) for r in data])
    assert np.array_equal(ranks["v2"] < 30, [bool(r["v2"]) for r in data])
    for side, label in enumerate(("open", "close")):
        for period, sample in (("later", later), ("extension", forward)):
            mask = sample & (s[ids] == side)
            print(period, label, mask.sum(), "draws")
            for key in (
                ["route", "bothtail", "consensus"]
                if k == 3
                else ["route", "fit", "blend"]
            ):
                r = ranks[key][mask]
                print(
                    key,
                    int((r < 30).sum()),
                    int(((r >= 30) & (r < 60)).sum()) if k == 3 else "",
                )
    summarize(k, ranks, t[ids], early, later, forward)


def summarize(k, ranks, event_dates, early, later, forward):
    for name, mask in [("selection", early), ("later", later), ("extension", forward)]:
        print(name, mask.sum(), "first / second / combined" if k == 3 else "first")
        for key, rank in ranks.items():
            if k == 2 and key.endswith("tail"):
                continue
            hits = int(((rank < 30) & mask).sum())
            total = int(((rank < 60) & mask).sum())
            print(key, hits, *([total - hits, total] if k == 3 else []))
        if name == "selection":
            continue
        choices = ["tail", "consensus", "bothtail"] if k == 3 else ["blend", "fit"]
        for key in choices:
            for start, end in [(0, 30), (30, 60), (0, 60)] if k == 3 else [(0, 30)]:

                def hit(model, mask=mask, start=start, end=end):
                    r = ranks[model][mask]
                    return ((r >= start) & (r < end)).astype(int)

                delta = hit(key) - hit("route")
                dates = event_dates[mask]
                _, groups = np.unique(dates, return_inverse=True)
                days = np.bincount(groups)
                changes = np.bincount(groups, weights=delta)
                draws = np.random.default_rng(42).integers(
                    len(days), size=(10000, len(days))
                )
                interval = np.percentile(
                    100 * changes[draws].sum(1) / days[draws].sum(1), [2.5, 97.5]
                )
                print(
                    key,
                    start + 1,
                    end,
                    "gained",
                    sum(delta > 0),
                    "lost",
                    sum(delta < 0),
                    "pp interval",
                    interval.round(2),
                )


for kind, k in [("SP", 3), ("DP", 2)]:
    run(kind, k)
