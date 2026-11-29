"""Test small, guarded adjustments after the primary one-digit search."""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np

from one_digit_study import (
    FEATURES, WEIGHTS, WINDOWS, features, hit_vector, read_inputs, standardize, summary, values,
)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("marginals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    events, history, _ = read_inputs(args.source, args.marginals)
    iso = np.array([event[0] for event in events])
    opened = np.array([event[2] == "open" for event in events])
    actual = np.stack([values(event[3]) for event in events])
    probs = np.array([event[4] for event in events])
    months = np.array([int(day[5:7]) for day in iso])
    folds = [months <= 8, months == 9, months == 10, months == 11]
    base = standardize(probs)
    base_pick = np.argmax(probs, axis=1)
    baseline = hit_vector(probs, actual)
    bank = standardize(features(events, history))

    dates, date_idx = np.unique(iso, return_inverse=True)
    indices = np.arange(len(events))
    unique = set()
    for f, w, scale in itertools.product(range(len(FEATURES)), range(len(WINDOWS)), WEIGHTS):
        picks = np.argmax(base + scale * bank[:, w, f], axis=1).astype(np.uint8)
        unique.add(picks.tobytes())
    diagnostics = {
        "distinct_forecast_vectors_primary": len(unique),
        "uniform_digit_expected_hits": [float(actual[fold].mean() * fold.sum()) for fold in folds],
        "digit_rates_by_month": {
            month: actual[months == int(month)].mean(axis=0).tolist()
            for month in sorted({day[5:7] for day in iso})
        },
    }
    switches = []
    for family, window, weight in itertools.product(
        ("pooled", "local", "pooled_transition", "pool_weekday", "gap_vs_rate"),
        (5, 40, 160),
        (.0625, .125, .25),
    ):
        score = base + weight * bank[:, WINDOWS.index(window), FEATURES.index(family)]
        pick = np.argmax(score, axis=1)
        hits = actual[indices, pick].astype(np.int8)
        sorted_prob = np.sort(probs, axis=1)
        margin = sorted_prob[:, -1] - sorted_prob[:, -2]
        for cap in (.003, .01, .03, float("inf")):
            for lookback, threshold in ((0, 0), (12, 1), (22, 2)):
                if lookback:
                    guarded = np.zeros(len(events), dtype=bool)
                    for side in (opened, ~opened):
                        gain = np.bincount(date_idx[side], weights=(hits - baseline)[side], minlength=len(dates))
                        total = np.concatenate(([0.], np.cumsum(gain)))
                        past = total[np.arange(len(dates))] - total[np.maximum(0, np.arange(len(dates)) - lookback)]
                        guarded[side] = past[date_idx[side]] >= threshold
                else:
                    guarded = np.ones(len(events), dtype=bool)
                changed = (margin <= cap) & guarded & (pick != base_pick)
                routed = np.where(changed, hits, baseline)
                unique.add(np.where(changed, pick, base_pick).astype(np.uint8).tobytes())
                gains = [int((routed[fold] - baseline[fold]).sum()) for fold in folds[:3]]
                name = f"{family} / {window} draws / weight {weight} / margin {cap:g} / guard {lookback}:{threshold}"
                switches.append((gains, name, routed, changed))
    eligible = [item for item in switches if min(item[0]) >= 0 and sum(item[0][1:]) > 0]
    best = max(eligible or switches, key=lambda item: (min(item[0][1:]), sum(item[0][1:]), item[0][0]))
    gains, name, hits, changed = best
    full = {
        **diagnostics, "tested": len(switches), "eligible": len(eligible), "distinct_primary_plus_guarded": len(unique),
        "rule": name, "pre_november_gains": gains,
        "november_switches": int(changed[folds[-1]].sum()),
        **summary(hits, baseline, folds, opened, iso),
    }
    args.output.write_text(json.dumps(full, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(full, indent=2))


if __name__ == "__main__":
    main()
