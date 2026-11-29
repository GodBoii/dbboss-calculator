"""Adapt weights for normal V2 Open and Close using strictly earlier hit records."""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np

from long_history_one_digit import paired
from one_digit_study import date_number, read_inputs, standardize, values
from timing_one_digit import PERIODS, hit

CHANNELS = {"open": "open", "close_pre": "close"}


def cumulative(values: np.ndarray) -> np.ndarray:
    return np.vstack([np.zeros(values.shape[1]), values.cumsum(axis=0)])


def compare(stream: list, directory: Path, channel: str) -> dict:
    iso = np.array([row[0] for row in stream])
    market = np.array([row[1] for row in stream])
    actual = np.stack([values(row[3]) for row in stream])
    base_probability = np.array([row[4] for row in stream])
    base = standardize(base_probability)
    baseline = hit(base_probability, actual)
    with np.load(directory / f"timing-{channel}-scores.npz") as timing:
        learners = np.stack([timing[name] for name in timing.files], axis=1)
    with np.load(directory / f"edge-{channel}-scores.npz") as edge:
        relationships = standardize(edge["relations"]).reshape(len(stream), -1, 10)
    experts = np.concatenate([learners, relationships], axis=1)
    assert experts.shape == (len(stream), 15, 10)
    picks = (.75 * base[:, None, :] + .25 * experts).argmax(axis=2)
    delta = actual[np.arange(len(stream))[:, None], picks] - baseline[:, None]
    days = np.array([date_number(day) for day in iso])
    trading_days, day_index = np.unique(days, return_inverse=True)
    deltas = np.zeros((len(trading_days), experts.shape[1]))
    np.add.at(deltas, day_index, delta)
    pooled_prefix = cumulative(deltas)
    pooled_denominator = np.concatenate([[0], np.bincount(day_index).cumsum()])
    masks = {name: (iso >= start) & (iso < stop) for name, start, stop in PERIODS}
    tune = (iso >= "2025-10-01") & (iso < "2026-01-01")
    candidates = {"V2": baseline}
    for lookback in (30, 60, 120, 240):
        start = np.searchsorted(trading_days, trading_days - lookback)
        end = np.arange(len(trading_days))
        global_rate = (pooled_prefix[end] - pooled_prefix[start]) / (
            pooled_denominator[end] - pooled_denominator[start] + 40
        )[:, None]
        own_rate = np.zeros_like(delta)
        for name in np.unique(market):
            market_mask = market == name
            dates = days[market_mask]
            assert np.all(np.diff(dates) > 0)
            prefix = cumulative(delta[market_mask])
            left = np.searchsorted(dates, dates - lookback)
            right = np.arange(len(dates))
            own_rate[market_mask] = (prefix[right] - prefix[left]) / (right - left + 30)[:, None]
        for local, sharpness, budget, gate in itertools.product(
            (0., .5, 1.), (8., 32.), (.10, .25, .50), (0., .005),
        ):
            advantage = (1 - local) * global_rate[day_index] + local * own_rate
            adjusted = sharpness * (advantage - advantage.max(axis=1, keepdims=True))
            mixture = np.exp(adjusted)
            mixture /= mixture.sum(axis=1, keepdims=True)
            score = (1 - budget) * base + budget * np.einsum("ij,ijk->ik", mixture, experts)
            routed = np.where(advantage.max(axis=1) > gate, hit(score, actual), baseline)
            name = f"{lookback}d / local={local:g} / sharpness={sharpness:g} / mix={budget:g} / gate={gate:g}"
            candidates[name] = routed
    finalist = max(candidates, key=lambda name: int((candidates[name] - baseline)[tune].sum()))
    scores = {name: {key: int(hits[period].sum()) for key, period in masks.items()} for name, hits in candidates.items()}
    result = {
        "variants": len(candidates) - 1, "finalist": finalist,
        "validation_hits": int(candidates[finalist][tune].sum()), "validation_baseline": int(baseline[tune].sum()),
        "checks": {key: paired(candidates[finalist], baseline, period, iso) for key, period in masks.items()},
        "all_rule_hits": scores,
    }
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("source", "before", "scores", "output"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    events, _, _ = read_inputs(args.source, args.before)
    result = {
        channel: compare([row for row in events if row[2] == side], args.scores, channel)
        for channel, side in CHANNELS.items()
    }
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    for channel, data in result.items():
        print(channel, data["finalist"], data["validation_hits"], data["validation_baseline"], data["checks"])


if __name__ == "__main__":
    main()
