"""Hold the target dates fixed while extending the peer model's fit history."""
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from cadence import context
from long_features import load_extended
from long_score import metrics, peer_fit
from score import load


def replay(rows):
    features = [x[:, [2, 3, 6, 7]] for x in context(rows, range(7)).values()]
    result = {}
    for side in [0, 1]:
        valid = np.array([r["outcomes"][side] != 1 for r in rows])
        records = [r for r, ok in zip(rows, valid) if ok]
        y = np.array([int(r["outcomes"][side] == 2) for r in records])
        p = np.array([r["features"][side][0] for r in records])
        peers = [x[valid] for x in features]
        month = np.array([r["day"][:7] for r in records])
        sunday = np.array([date.fromisoformat(r["day"]).weekday() == 6 for r in records])[:, None]
        for m in np.unique(month[month >= "2026-05"]):
            test = month == m
            q = peer_fit(peers, sunday, y, p, month < m, test)
            for i, value in zip(np.flatnonzero(test), q):
                r = records[i]
                result[side, r["day"], r["market"]] = (int(y[i]), p[i], value)
    return result


def compare(short, long):
    original = json.loads(Path(__file__).with_name("peer_check.json").read_text())["equalAverage"]
    results = {}
    for side, name in enumerate(["Open", "Close"]):
        scores = {}
        for label, start, end in [("selection","05","07"), ("audit","08","11"), ("december","12","12"),
                                  ("total","05","12")]:
            keys = sorted(k for k in short if k[0] == side and start <= k[1][5:7] <= end)
            assert all(k in long and long[k][0] == short[k][0] for k in keys)
            days = np.array([k[1] for k in keys])
            y, p, q = np.array([short[k] for k in keys]).T
            _, extended, expanded = np.array([long[k] for k in keys]).T
            scores[label] = dict(n=len(keys), changedProduction=int((abs(extended-p) > 1e-12).sum()),
                                 **{k:metrics(days, y, a) for k,a in [
                                     ("originalProduction",p), ("originalPeer",q),
                                     ("extendedProduction",extended), ("extendedPeer",expanded)]})
            if side and label != "total":
                for metric, value in scores[label]["originalPeer"].items():
                    assert abs(original[label]["candidate"][metric]-value) < 1e-10
        results[name] = scores
    return results


if __name__ == "__main__":
    i = sys.argv.index("--short")
    rows, _ = load_extended(sys.argv[1], sys.argv[2:i])
    with threadpool_limits(limits=1):
        print(json.dumps(compare(replay(load(sys.argv[i+1:])), replay(rows)), indent=2, allow_nan=False))
