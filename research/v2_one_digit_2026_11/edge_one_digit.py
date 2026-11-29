"""Test ordered source-to-target digit relations with a date cutoff."""
from __future__ import annotations

import argparse
import gzip
import itertools
import json
from pathlib import Path

import numpy as np

from long_history_one_digit import paired
from one_digit_study import date_number, read_inputs, standardize, values
from timing_one_digit import CHANNELS, PERIODS, hit, selection

LOOKBACKS = (180, 365, 730)
WEIGHTS = (.1, .25, .5, 1.)


def date_lookup(history: dict) -> dict:
    return {
        market: {day: (np.stack([values(panel) for panel in (op, cl)]),
                       np.array([sum(map(int, panel)) % 10 for panel in (op, cl)]))
                 for day, op, cl in rows}
        for market, rows in history.items()
    }


def edges(charts: dict, timings: dict, channel: str) -> dict:
    out = {}
    is_open = channel == "open"
    known = channel == "close_known"
    target_side = int(not is_open)
    for target, labels in charts.items():
        latest = timings[target]["closeMinutes" if known else "openMinutes"] - 45
        candidates = [(source, side) for source in charts if source != target
                      for side, clock in enumerate(("openMinutes", "closeMinutes"))
                      if timings[source][clock] < latest]
        if known:
            candidates.append((target, 0))
        models = []
        for source, side in candidates:
            shared = np.array(sorted(charts[source].keys() & labels.keys()))
            outcomes = np.stack([labels[day][0][target_side] for day in shared])
            inputs = np.stack([charts[source][day][0][side] for day in shared])
            suttas = np.array([charts[source][day][1][side] for day in shared])
            models.append((source, side, shared, outcomes, inputs, suttas))
        out[target] = models
    return out


def relate(bank: dict, charts: dict, events: list, known: dict, channel: str) -> np.ndarray:
    scores = np.zeros((len(events), len(LOOKBACKS), 3, 10), dtype=np.float32)
    for i, (iso, market, _, _, _) in enumerate(events):
        target_day = date_number(iso)
        earned = np.zeros((len(LOOKBACKS), 3, 1))
        for source, side, shared, outcomes, inputs, suttas in bank[market]:
            src = charts[source].get(target_day)
            if source == market and channel == "close_known":
                panel = known[iso, market]["open"]
                vector = values(panel)
                source_sum = sum(map(int, panel)) % 10
            elif src is not None:
                vector = src[0][side]
                source_sum = src[1][side]
            else:
                continue
            end = np.searchsorted(shared, target_day)
            for wi, window in enumerate(LOOKBACKS):
                start = np.searchsorted(shared, target_day - window)
                y = outcomes[start:end]
                if len(y) < 35:
                    continue
                assert shared[end - 1] < target_day
                summary = y.mean(axis=0)
                masks = (
                    inputs[start:end] == vector,
                    (suttas[start:end] == source_sum)[:, None],
                    (inputs[start:end].sum(axis=1) == vector.sum())[:, None],
                )
                for axis, match in enumerate(masks):
                    count = match.sum(axis=0)
                    numerator = (y * match).sum(axis=0)
                    scores[i, wi, axis] += (numerator - count * summary) / (count + 70)
                    earned[wi, axis] += 1
        scores[i] /= np.maximum(earned, 1)
    return scores


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("source", "before", "after", "timings", "output"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    events, history, _ = read_inputs(args.source, args.before)
    with gzip.open(args.after, "rt", encoding="utf-8") as handle:
        known = {(row["iso"], row["market"]): row for row in map(json.loads, handle)}
    timings = json.loads(args.timings.read_text(encoding="utf-8"))
    charts = date_lookup(history)
    result = {}
    for name in CHANNELS:
        stream = [row for row in events if row[2] == ("open" if name == "open" else "close")]
        grouped = edges(charts, timings, name)
        relations = relate(grouped, charts, stream, known, name)
        np.savez_compressed(args.output.with_name(f"edge-{name}-scores.npz"), relations=relations)
        iso = np.array([row[0] for row in stream])
        actual = np.stack([values(row[3]) for row in stream])
        base = np.array([known[row[0], row[1]]["outputs"]["close"]["marginal"] if name == "close_known" else row[4] for row in stream])
        baseline = hit(base, actual)
        fits = {"V2 at matched timing": baseline}
        for w, signal, influence in itertools.product(range(3), range(3), WEIGHTS):
            adjustment = standardize(relations[:, w, signal])
            label = ("same digit", "source Sutta", "source panel type")[signal]
            fits[f"{label} / {LOOKBACKS[w]} days / weight {influence:g}"] = hit(standardize(base) + influence * adjustment, actual)
        finalist = max(fits, key=lambda method: selection(fits[method] - baseline, iso))
        masks = {metric: (iso >= start) & (iso < end) for metric, start, end in PERIODS}
        result[name] = {
            "finalist": finalist,
            "settings": len(fits) - 1,
            "metrics": {method: {metric: paired(hits, baseline, mask, iso) for metric, mask in masks.items()}
                        for method, hits in fits.items()},
        }
        print(name, finalist, result[name]["metrics"][finalist]["all checks"], flush=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
