"""Compare retranked, disjoint SP 30 and DP 20 with their exact copied baselines."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND, PANELS
from top40_learned_cutoff import fit, ranks
from top40_transition import PERIODS


def select_tail(scores: np.ndarray, base: np.ndarray, top: np.ndarray, kind: int, keep: int) -> np.ndarray:
    scores = scores.copy()
    scores[:, KIND != kind] = -np.inf
    rows = np.arange(len(scores))[:, None]
    scores[rows, top] = -np.inf
    scores[rows, base[:, :keep]] = -np.inf
    tail = np.argsort(-scores, axis=1, kind="stable")[:, :base.shape[1] - keep]
    assert np.isfinite(scores[rows, tail]).all()
    return np.concatenate((base[:, :keep], tail), axis=1)


def study(rows: list[dict], channel: str, name: str, kind: int) -> dict:
    dates = np.array([row["date"] for row in rows])
    target = np.array([row["actual"][channel != "open"] for row in rows])
    top = np.array([row[channel]["experts"]["sp30"][:10] for row in rows])
    base = np.array([row[channel]["specialistCopies"][name] for row in rows])
    assert base.shape == (len(rows), 30 if kind == 3 else 20)
    assert np.all(KIND[base] == kind) and not (base[:, :, None] == top[:, None, :]).any()
    original = (base == target[:, None]).any(axis=1)
    legacy = np.array([row[channel]["hits"]["merged60"] for row in rows], dtype=bool)
    top_hits = (top == target[:, None]).any(axis=1)
    score = np.log(np.array([row[channel]["probabilities"] for row in rows]))
    rank_bonus = np.zeros(score.shape)
    rank_bonus[np.arange(len(base))[:, None], base] = np.linspace(1, 0.2, base.shape[1])
    evidence = np.zeros_like(score)
    for i, row in enumerate(rows):
        experts = row[channel]["experts"]
        for source in ("local", "pooled", "recent", "full40"):
            evidence[i, experts[source]] += np.arange(40, 0, -1) / 160
    results = []

    def evaluate(candidate: np.ndarray) -> dict:
        hit = (candidate == target[:, None]).any(axis=1)
        periods = {}
        for block, (start, end) in PERIODS.items():
            present = (dates >= start) & (dates < end)
            eligible = present & (KIND[target] == kind)
            periods[block] = {"typed_draws": int(eligible.sum()), "base": int((original & eligible).sum()),
                              "hits": int((hit & eligible).sum()), "wins": int((hit & ~original & eligible).sum()),
                              "losses": int((~hit & original & eligible).sum()),
                              "legacy60": int((legacy & present).sum()),
                              "adjusted60": int((((legacy & ~original) | hit | top_hits) & present).sum())}
        return periods

    for keep in (0, base.shape[1] // 2, base.shape[1] - 4):
        for anchor in (0.5, 1.5, 3.0):
            for consensus in (0, 0.5, 1.5):
                candidate = select_tail(score + anchor * rank_bonus + consensus * evidence, base, top, kind, keep)
                results.append(dict(method="fixed", keep=keep, anchor=anchor, consensus=consensus, periods=evaluate(candidate)))

    rank_features = [np.stack([ranks(row[channel]["experts"][source]) for row in rows])
                     for source in ("local", "pooled", "recent", "full40")]
    features = np.stack([score, rank_bonus, *rank_features], axis=-1)
    eligible = np.broadcast_to(KIND == kind, score.shape).copy()
    row_index = np.arange(len(rows))
    eligible[row_index[:, None], top] = False
    train = (dates < "2026-09-01") & eligible[row_index, target]
    for ridge in (0.1, 0.5):
        weights = fit(features[train], eligible[train], target[train], ridge)
        adjusted = features @ weights
        for keep in (0, base.shape[1] // 2, base.shape[1] - 4):
            for strength in (0.5, 1.0):
                candidate = select_tail((1 - strength) * (score + 1.5 * rank_bonus) + strength * adjusted, base, top, kind, keep)
                results.append(dict(method="trained", keep=keep, ridge=ridge, strength=strength,
                                    weights=weights.tolist(), periods=evaluate(candidate)))

    def gain(candidate, name):
        counts = candidate["periods"][name]
        return counts["wins"] - counts["losses"]
    viable = (r for r in results if gain(r, "development") >= 0 and gain(r, "selection") > 0)
    return {"selected": max(viable, key=lambda r: (gain(r, "selection"), gain(r, "development")), default=None),
            "variants": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    manifests = {}
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as source:
            header = json.loads(next(source))
            key = (header["start"], header["end"], header["shards"], json.dumps(header["sources"]))
            shards = manifests.setdefault(key, set())
            assert header["shard"] not in shards
            shards.add(header["shard"])
            rows.extend(json.loads(line) for line in source if line.strip())
    assert all(shards == set(range(key[2])) for key, shards in manifests.items())
    assert len(rows) == len({(row["date"], row["market"]) for row in rows})
    report = {channel: {name: study(rows, channel, name, kind) for name, kind in (("sp", 3), ("dp", 2))}
              for channel in ("open", "close", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
