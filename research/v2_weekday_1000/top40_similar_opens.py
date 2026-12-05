"""Backtest a weighted history of similar panels against both pick budgets."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import DIGITS, KIND, PANELS, SUTTA
from top40_open import merged_history
from top40_probability_budget import forecast
from top40_transition import PERIODS, chart_history, transition_pairs


MULTISETS = np.eye(10)[DIGITS].sum(axis=1)
DISTANCE = np.abs(MULTISETS[:, None, :] - MULTISETS[None, :, :]).sum(axis=-1) / 2
DISTANCE += 0.5 * (SUTTA[:, None] != SUTTA[None, :])
DISTANCE += 0.5 * (KIND[:, None] != KIND[None, :])


def context_lift(history, market, day, channel, declared_open, bandwidth, pooling):
    """Use exponentially weighted similarity and express its effect over an unconditional prior."""
    actual = np.zeros(len(PANELS))
    conditional = np.zeros(len(PANELS))
    local = history[market]
    local = local[(local[:, 0] >= day - 730) & (local[:, 0] < day)]
    if not len(local):
        return actual
    reference = int(local[-1, 2]) if channel == "open" else declared_open
    for name, rows in history.items():
        prior = rows[(rows[:, 0] >= day - 730) & (rows[:, 0] < day)]
        inputs, outcomes = transition_pairs(prior, channel)
        age = day - (prior[1:, 0] if channel == "open" else prior[:, 0])
        recency = np.exp(-age / 365) * (1 if name == market else pooling)
        similar = recency * np.exp(-DISTANCE[reference, inputs] / bandwidth)
        actual += np.bincount(outcomes, weights=recency, minlength=len(PANELS))
        conditional += np.bincount(outcomes, weights=similar, minlength=len(PANELS))
    marginal = (actual + 1) / (actual.sum() + len(PANELS))
    posterior = (conditional + 50 * marginal) / (conditional.sum() + 50)
    return np.log(posterior / marginal)


def evaluate(events, historical, extension, channel):
    dates = np.array([entry["date"] for entry in events])
    actual = np.array([entry["actual"][channel == "known"] for entry in events])
    base = np.array([entry[channel]["experts"]["sp30"] for entry in events])
    anchor = np.log(np.array([entry[channel]["probabilities"] for entry in events]))
    current = (base == actual[:, None]).any(axis=1)
    old = np.array([entry[channel]["hits"]["merged60"] for entry in events], dtype=bool)
    recipes = []
    for bandwidth in (0.5, 1, 2):
        for pooling in (0.2, 1):
            lift = np.stack([context_lift(historical if entry["date"] < "2026-12-02" else extension, entry["market"],
                                         date.fromisoformat(entry["date"]).toordinal(), channel,
                                         entry["actual"][0] if channel == "known" else None, bandwidth, pooling)
                             for entry in events])
            for weight in (0.25, 0.75):
                adjusted = anchor + weight * lift
                for retain in (10, 24, 32):
                    hit = (forecast(adjusted, base, retain) == actual[:, None]).any(axis=1)
                    blocks = {}
                    for name, (start, end) in PERIODS.items():
                        mask = (dates >= start) & (dates < end)
                        blocks[name] = {"draws": int(mask.sum()), "hits": int(hit[mask].sum()),
                                        "current40": int(current[mask].sum()), "old60": int(old[mask].sum()),
                                        "wins": int((hit[mask] & ~old[mask]).sum()), "losses": int((~hit[mask] & old[mask]).sum())}
                    recipes.append(dict(bandwidth=bandwidth, pooling=pooling, weight=weight, retain=retain, periods=blocks))
    def gain(candidate, name):
        block = candidate["periods"][name]
        return block["hits"] - block["current40"]
    selected = max((r for r in recipes if gain(r, "development") >= 0 and gain(r, "selection") > 0),
                   key=lambda r: (gain(r, "selection"), gain(r, "development")), default=None)
    return {"selected": selected, "variants": recipes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("extension_chart", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as stream:
            next(stream)
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert len(rows) == len({(row["market"], row["date"]) for row in rows})
    historical, extension = merged_history(), chart_history(args.extension_chart)
    report = {channel: evaluate(rows, historical, extension, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
