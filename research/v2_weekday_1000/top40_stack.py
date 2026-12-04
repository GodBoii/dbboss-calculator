"""Test regularized pooling of existing 40-panel experts."""

import argparse
import json
from pathlib import Path

import numpy as np

from learn_joint import fit
from study import KIND


def expert_feature(panels: list[int]) -> np.ndarray:
    scores = np.zeros(220)
    scores[panels] = np.linspace(1.0, 0.2, len(panels))
    return scores


def replay_features(event: dict, channel: str) -> np.ndarray:
    experts = event[channel]["experts"]
    names = ("proportional40", "full40", "sp30", "local", "recent", "pooled")
    vectors = [KIND == 1, KIND == 2, *(expert_feature(experts[name]) for name in names)]
    if channel != "open":
        vectors.append(expert_feature(experts.get("fitted40", experts["full40"])))
    if channel == "known":
        before = event["close"]["experts"]
        vectors.append(expert_feature(before.get("fitted40", before["full40"])))
    return np.stack(vectors, axis=1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("shards", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for shard in args.shards:
        with shard.open(encoding="utf-8-sig") as stream:
            next(stream)
            events.extend(json.loads(line) for line in stream if line.strip())
    keys = [f"{row['date']}/{row['market']}" for row in events]
    if len(keys) != len(set(keys)):
        raise ValueError("Duplicate replay rows")
    days = np.array([row["date"] for row in events])
    training = days < "2026-09-01"
    result = {}
    for channel in ("open", "close", "known"):
        inputs = np.ascontiguousarray([replay_features(row, channel) for row in events])
        actual = np.array([row["actual"][channel != "open"] for row in events])
        summaries = {}
        for ridge in (0.03, 0.3, 3.0):
            weights = fit(inputs[training], actual[training], ridge)
            picks = np.argsort(-(inputs @ weights), axis=1, kind="stable")[:, :40]
            hits = (picks == actual[:, None]).any(axis=1)
            control = np.array([row[channel]["hits"]["proportional40"] for row in events])
            periods = [(days >= start) & (days < end) for start, end in (
                ("2026-09-01", "2026-11-01"), ("2026-11-01", "2026-11-25"), ("2026-11-25", "2026-12-02"),
            )]
            summaries[str(ridge)] = {"weights": weights.tolist(), "periods": [
                {"draws": int(period.sum()), "hits": int(hits[period].sum()), "control": int(control[period].sum())}
                for period in periods
            ]}
        result[channel] = summaries
    args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
