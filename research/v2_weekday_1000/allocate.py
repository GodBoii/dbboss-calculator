"""Allocate 60 slots across panel types using causal rank calibration."""

import json
import sys
from pathlib import Path

import numpy as np

from study import CHANNELS, KIND, coverage_order, load_replay, paired_date_interval, rotation_control

BUCKET = 10
KIND_VALUES = (1, 2, 3)
UNIVERSE = np.arange(220)
SIZES = np.array([(KIND == kind).sum() for kind in KIND_VALUES])
BUCKET_SIZES = np.array([[max(0, min(BUCKET, size - offset)) for offset in range(0, 120, BUCKET)]
                         for size in SIZES])


def panel_buckets(event: dict, channel: str) -> np.ndarray:
    output = event["outputs"][channel]
    top, sp, dp = output["heads"]
    buckets = np.empty(220, dtype=int)
    for kind, preferred in ((1, top), (2, dp), (3, sp)):
        order = [p for p in dict.fromkeys(preferred + top + output["full"]) if KIND[p] == kind]
        buckets[order] = np.arange(len(order)) // BUCKET
    return buckets


def rate(count: np.ndarray, total: float, prior: np.ndarray, strength: int) -> np.ndarray:
    return (count + strength * prior) / (total + strength)


def panel_probabilities(buckets: np.ndarray, hits: np.ndarray, kind_rate: np.ndarray,
                        prior_strength: int) -> np.ndarray:
    mass = np.zeros(220)
    for slot, kind in enumerate(KIND_VALUES):
        pool_rate = BUCKET_SIZES[slot] / SIZES[slot]
        by_bucket = rate(hits[slot], hits[slot].sum(), pool_rate, prior_strength)
        panels = UNIVERSE[KIND == kind]
        indices = buckets[panels]
        mass[panels] = kind_rate[slot] * by_bucket[indices] / BUCKET_SIZES[slot, indices]
    return mass


def evaluate(events: list[dict], channel: str) -> dict:
    days = np.array([event["iso"] for event in events])
    markets = np.array([event["market"] for event in events])
    actual = np.array([event["outputs"][channel]["actual"] for event in events])
    open_kind = KIND[np.array([event["open"] for event in events])]
    actual_kind = KIND[actual] - 1
    event_buckets = np.array([panel_buckets(event, channel) for event in events])
    actual_buckets = event_buckets[np.arange(len(events)), actual]
    scopes = (15, 30, 60)
    priors = (30, 90, 180)
    base_order = [coverage_order(event["outputs"][channel]) for event in events]
    base = np.array([panel in order for panel, order in zip(actual, base_order, strict=True)])
    alternatives = []
    coverage = []
    distinct_days = np.unique(days)
    for window in scopes:
        lookback = {day: (days < day) & (days >= distinct_days[max(0, j - window)])
                    for j, day in enumerate(distinct_days)}
        for strength in priors:
            for method in ("pooled", "market", "market_context"):
                predictions = []
                for i, (market, day, buckets) in enumerate(zip(markets, days, event_buckets, strict=True)):
                    prior = lookback[day]
                    if prior.sum() < 120:
                        predictions.append(base[i])
                        continue
                    market_mask = prior & (markets == market)
                    scope = prior if method == "pooled" else market_mask
                    pool = np.bincount(actual_kind[prior], minlength=3)
                    regularized_pool = rate(pool, pool.sum(), np.array([0.006, 0.26, 0.734]), 120)
                    if method == "market_context" and channel == "close_known":
                        scope = scope & (open_kind == open_kind[i])
                    local = np.bincount(actual_kind[scope], minlength=3)
                    kind_rate = rate(local, local.sum(), regularized_pool, strength)
                    hits = np.zeros((3, 12), dtype=int)
                    np.add.at(hits, (actual_kind[prior], actual_buckets[prior]), 1)
                    mass = panel_probabilities(buckets, hits, kind_rate, strength)
                    # Ties keep V2-supported panels ahead of numerical order.
                    supported = np.isin(UNIVERSE, base_order[i])
                    selected = np.lexsort((UNIVERSE, -supported.astype(int), -mass))[:60]
                    predictions.append(actual[i] in selected)
                alternatives.append({"lookback_dates": window, "shrinkage": strength, "scope": method})
                coverage.append(np.array(predictions))
    periods = (days < "2026-09-01", (days >= "2026-09-01") & (days < "2026-10-01"),
               (days >= "2026-10-01") & (days < "2026-11-01"), days >= "2026-11-01")
    counts = [int(base[period].sum()) for period in periods]
    for candidate, hits in zip(alternatives, coverage, strict=True):
        candidate["gains"] = [int(hits[period].sum()) - count for period, count in zip(periods, counts, strict=True)]
    eligible = [i for i, candidate in enumerate(alternatives) if candidate["gains"][0] >= 0 and candidate["gains"][1] > 0]
    selected = max(eligible, default=None, key=lambda i: (alternatives[i]["gains"][1], alternatives[i]["gains"][0], -i))
    chosen = base if selected is None else coverage[selected]
    held = periods[2] | periods[3]
    delta = chosen[held].astype(int) - base[held].astype(int)
    return {"baseline": counts, "selected": selected, "hits": [int(chosen[m].sum()) for m in periods],
            "candidates": alternatives, "held_interval_pp": paired_date_interval(delta, days[held]),
            "held_p": rotation_control(delta, days[held])}


def main() -> None:
    replay_dir, output = map(Path, sys.argv[1:])
    events = load_replay(replay_dir)
    results = {channel: evaluate(events, channel) for channel in CHANNELS}
    for channel, result in results.items():
        print(channel, result["baseline"], result["hits"], result["held_interval_pp"], result["held_p"])
    output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
