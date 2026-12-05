"""Evaluate causal rank-band calibration for the exact SP and DP copy lists."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND
from top40_rank_band import band_ids, causal_rates
from top40_specialists import select_tail
from top40_transition import PERIODS


def evaluate(rows: list[dict], phase: str, label: str, kind: int) -> dict:
    dates = np.array([row["date"] for row in rows])
    days = dates.astype("datetime64[D]").astype(int)
    target = np.array([row["actual"][phase != "open"] for row in rows])
    top = np.array([row[phase]["experts"]["sp30"][:10] for row in rows])
    base = np.array([row[phase]["specialistCopies"][label] for row in rows])
    prob = np.array([row[phase]["probabilities"] for row in rows])
    hit0 = (base == target[:, None]).any(axis=1)
    typed = KIND[target] == kind
    rank = np.zeros(prob.shape)
    rank[np.arange(len(base))[:, None], base] = np.linspace(1, 0.2, base.shape[1])
    alternative = []
    for width in (5, 10):
        groups = band_ids(prob, base, width)
        size = int(groups.max()) + 1
        counts = np.stack([np.bincount(row, minlength=size) for row in groups])
        hits = np.eye(size, dtype=int)[groups[np.arange(len(rows)), target]]
        for span in (45, 90, 180):
            rate = causal_rates(days, counts, hits, span)[np.arange(len(rows))[:, None], groups]
            for weight in (0.25, 0.5):
                for keep in (base.shape[1] // 2, base.shape[1] - 4):
                    scores = (1 - weight) * np.log(prob) + weight * np.log(rate) + 0.5 * rank
                    picks = select_tail(scores, base, top, kind, keep)
                    hit = (picks == target[:, None]).any(axis=1)
                    metrics = {}
                    for block, (start, end) in PERIODS.items():
                        mask = typed & (dates >= start) & (dates < end)
                        metrics[block] = {"n": int(mask.sum()), "base": int((hit0 & mask).sum()), "hits": int((hit & mask).sum()),
                                          "wins": int((hit & ~hit0 & mask).sum()), "losses": int((~hit & hit0 & mask).sum())}
                    alternative.append(dict(width=width, span=span, weight=weight, keep=keep, periods=metrics))

    def gain(rule: dict, phase: str) -> int:
        block = rule["periods"][phase]
        return block["wins"] - block["losses"]

    qualified = [r for r in alternative if gain(r, "development") >= 0 and gain(r, "selection") > 0]
    return {"selected": max(qualified, key=lambda r: (gain(r, "selection"), gain(r, "development")), default=None),
            "variants": alternative}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    manifest = {}
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as stream:
            header = json.loads(next(stream))
            key = (header["start"], header["end"], header["shards"], json.dumps(header["sources"]))
            shards = manifest.setdefault(key, set())
            assert header["shard"] not in shards
            shards.add(header["shard"])
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert all(shards == set(range(key[2])) for key, shards in manifest.items())
    assert len(rows) == len({(row["date"], row["market"]) for row in rows})
    report = {phase: {label: evaluate(rows, phase, label, kind) for label, kind in (("sp", 3), ("dp", 2))}
              for phase in ("open", "close", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
