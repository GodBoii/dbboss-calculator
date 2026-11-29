"""Fuse schedule-aware learners and source-to-target estimates at a one-digit budget."""
from __future__ import annotations

import argparse
import gzip
import itertools
import json
from pathlib import Path

import numpy as np

from edge_one_digit import LOOKBACKS
from long_history_one_digit import paired
from one_digit_study import read_inputs, standardize, values
from timing_one_digit import CHANNELS, PERIODS, coverage, hit, selection

BLENDS = ((.05, .05), (.10, .05), (.05, .10), (.15, .10), (.10, .15), (.25, .25))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("source", "before", "after", "directory"):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    events, _, _ = read_inputs(args.source, args.before)
    with gzip.open(args.after, "rt", encoding="utf-8") as handle:
        known = {(row["iso"], row["market"]): row for row in map(json.loads, handle)}
    out = {}
    for channel in CHANNELS:
        stream = [row for row in events if row[2] == ("open" if channel == "open" else "close")]
        iso = np.array([row[0] for row in stream])
        actual = np.stack([values(row[3]) for row in stream])
        base = np.array([known[row[0], row[1]]["outputs"]["close"]["marginal"] if channel == "close_known" else row[4] for row in stream])
        baseline = hit(base, actual)
        base_scaled = standardize(base)
        with np.load(args.directory / f"timing-{channel}-scores.npz") as archive:
            timing = {name: archive[name] for name in archive.files}
        with np.load(args.directory / f"edge-{channel}-scores.npz") as archive:
            edge = standardize(archive["relations"])
        assert edge.shape == (len(stream), len(LOOKBACKS), 3, 10)
        assert all(scores.shape == base.shape for scores in timing.values())
        masks = {name: (iso >= start) & (iso < stop) for name, start, stop in PERIODS}
        best_key = (0, 0)
        finalist = "V2 at matched timing"
        chosen_scores = base
        candidates = []
        unique = set()
        for model, window, signal, (model_weight, edge_weight) in itertools.product(timing, range(3), range(3), BLENDS):
            scores = ((1 - model_weight - edge_weight) * base_scaled + model_weight * timing[model]
                      + edge_weight * edge[:, window, signal])
            picks = scores.argmax(axis=1)
            unique.add(picks.astype(np.uint8).tobytes())
            hits = actual[np.arange(len(scores)), picks]
            label = ("same digit", "source Sutta", "source type")[signal]
            name = f"{model} [{model_weight:g}] + {label} {LOOKBACKS[window]} days [{edge_weight:g}]"
            key = selection(hits - baseline, iso)
            if key[0] > 0 and key > best_key:
                best_key, finalist, chosen_scores = key, name, scores
            candidates.append({"name": name, "selection_key": key,
                               "hits": {period: int(hits[test].sum()) for period, test in masks.items()}})
        chosen = hit(chosen_scores, actual)
        out[channel] = {
            "settings": len(candidates), "distinct_forecasts": len(unique),
            "finalist": finalist, "selection_key": best_key,
            "metrics": {name: paired(chosen, baseline, test, iso) for name, test in masks.items()},
            "coverage": coverage(chosen_scores, iso, actual)["margin"],
            "rules": candidates,
        }
        print(channel, finalist, out[channel]["metrics"]["all checks"], flush=True)
    destination = args.directory / "fused-one-digit-results.json"
    destination.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
