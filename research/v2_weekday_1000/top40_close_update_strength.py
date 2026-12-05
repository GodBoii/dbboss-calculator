"""Test whether conditioning on Open helps only when it adds useful evidence."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND, PANELS
from top40_probability_budget import forecast
from top40_transition import PERIODS


def update_features(before: np.ndarray, after: np.ndarray, open_panel: np.ndarray) -> dict[str, np.ndarray]:
    midpoint = (before + after) / 2
    shift = (before * np.log(before / midpoint) + after * np.log(after / midpoint)).sum(axis=1) / 2
    concentration = (after * np.log(after)).sum(axis=1) - (before * np.log(before)).sum(axis=1)
    double_change = after[:, KIND == 2].sum(axis=1) - before[:, KIND == 2].sum(axis=1)
    return {"shift": shift, "concentration_change": concentration, "double_change": double_change,
            "open_kind": KIND[open_panel]}


def apply_weights(before: np.ndarray, after: np.ndarray, weights: np.ndarray) -> np.ndarray:
    return before * (1 - weights[:, None]) + after * weights[:, None]


def study(rows: list[dict]) -> dict:
    dates = np.array([row["date"] for row in rows])
    base = np.array([row["known"]["experts"]["sp30"] for row in rows])
    before = np.array([row["close"]["probabilities"] for row in rows])
    after = np.array([row["known"]["probabilities"] for row in rows])
    open_panel, actual = np.array([row["actual"] for row in rows]).T
    assert before.shape == after.shape == (len(rows), len(PANELS))
    current = (base == actual[:, None]).any(axis=1)
    legacy = np.array([row["known"]["hits"]["merged60"] for row in rows], dtype=bool)
    train = dates < "2026-09-01"
    features = update_features(before, after, open_panel)
    outputs = []

    def add(label, feature, threshold, weights, keep):
        ranking = forecast(apply_weights(before, after, weights), base, keep)
        hit = (ranking == actual[:, None]).any(axis=1)
        periods = {}
        for name, (start, end) in PERIODS.items():
            mask = (dates >= start) & (dates < end)
            periods[name] = {"draws": int(mask.sum()), "current40": int(current[mask].sum()),
                             "old60": int(legacy[mask].sum()), "hits": int(hit[mask].sum()),
                             "wins": int((hit[mask] & ~legacy[mask]).sum()), "losses": int((~hit[mask] & legacy[mask]).sum())}
        outputs.append(dict(label=label, feature=feature, threshold=threshold, protected=keep, periods=periods))

    for keep in (0, 24, 32):
        for fixed in (0, 0.5, 1):
            add(f"fixed_{fixed}", None, None, np.full(len(rows), fixed), keep)
        for name, values in features.items():
            threshold = float(np.median(values[train]))
            high = values >= threshold
            add("more_when_high", name, threshold, np.where(high, 1, 0.25), keep)
            add("less_when_high", name, threshold, np.where(high, 0.25, 1), keep)

    def gain(result, period):
        counts = result["periods"][period]
        return counts["hits"] - counts["current40"]
    viable = (result for result in outputs if gain(result, "development") >= 0 and gain(result, "selection") > 0)
    return {"selected": max(viable, key=lambda v: (gain(v, "selection"), gain(v, "development")), default=None), "variants": outputs}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as source:
            next(source)
            rows.extend(json.loads(line) for line in source if line.strip())
    assert len(rows) == len({(row["market"], row["date"]) for row in rows})
    args.output.write_text(json.dumps(study(rows), indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
