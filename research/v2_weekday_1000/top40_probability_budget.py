"""Compare uncapped model probabilities and frequency-calibrated panel type budgets."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND, PANELS
from top40_transition import PERIODS


def calibrate(probabilities: np.ndarray, masses: np.ndarray, strength: float, temperature: float) -> np.ndarray:
    """Keep the three types comparable while rescaling ranks within each type."""
    assert np.all(np.isfinite(probabilities) & (probabilities > 0))
    result = np.zeros_like(probabilities)
    for index, kind in enumerate((1, 2, 3)):
        mask = KIND == kind
        original = probabilities[:, mask]
        total = original.sum(axis=1)
        within = original ** temperature
        adjusted = (1 - strength) * total + strength * masses[:, index]
        result[:, mask] = within / within.sum(axis=1)[:, None] * adjusted[:, None]
    np.testing.assert_allclose(result.sum(axis=1), np.ones(len(result)), atol=1e-12)
    return result


def causal_masses(days: np.ndarray, markets: np.ndarray, actual_kind: np.ndarray, window: int) -> np.ndarray:
    output = np.zeros((len(days), 3))
    prior_kind = np.array([0.02, 0.25, 0.73]) * 50
    for day in np.unique(days):
        eligible = (days < day) & (days >= day - window)
        pool = np.bincount(actual_kind[eligible], minlength=4)[1:] + prior_kind
        pool /= pool.sum()
        for market in np.unique(markets[days == day]):
            same_market = markets == market
            local = np.bincount(actual_kind[eligible & same_market], minlength=4)[1:] + 50 * pool
            output[(days == day) & same_market] = local / local.sum()
    return output


def forecast(probabilities: np.ndarray, base: np.ndarray, protected: int) -> np.ndarray:
    score = probabilities.copy()
    score[np.arange(len(base))[:, None], base[:, :protected]] = -np.inf
    order = np.argsort(-score, axis=1, kind="stable")
    result = np.concatenate((base[:, :protected], order[:, :40 - protected]), axis=1)
    assert np.all(np.diff(np.sort(result, axis=1), axis=1) != 0)
    return result


def score(events: list[dict], channel: str) -> dict:
    dates = np.array([row["date"] for row in events])
    days = dates.astype("datetime64[D]").astype(int)
    markets = np.array([row["market"] for row in events])
    universe = np.array([row[channel]["probabilities"] for row in events])
    assert universe.shape == (len(events), len(PANELS))
    if channel == "known":
        before = np.array([row["close"]["probabilities"] for row in events])
    else:
        before = universe
    actual = np.array([row["actual"][channel == "known"] for row in events])
    base = np.array([row[channel]["experts"]["sp30"] for row in events])
    base_hits = (base == actual[:, None]).any(axis=1)
    old_hits = np.array([row[channel]["hits"]["merged60"] for row in events], dtype=bool)
    masses = causal_masses(days, markets, KIND[actual], 120)
    recipes = []
    for before_open in ((0, 0.5) if channel == "known" else (0,)):
        mixed = (1 - before_open) * universe + before_open * before
        for strength in (0, 0.5, 1.0):
            for temperature in (0.7, 1.0, 1.3):
                probabilities = calibrate(mixed, masses, strength, temperature)
                for protected in (0, 10, 24, 32):
                    hit = (forecast(probabilities, base, protected) == actual[:, None]).any(axis=1)
                    recipes.append({"before_open_weight": before_open, "type_calibration": strength,
                                    "exponent": temperature, "protected": protected, "periods": {
                        name: {"draws": int(mask.sum()), "hits": int(hit[mask].sum()), "current40": int(base_hits[mask].sum()),
                               "old60": int(old_hits[mask].sum()), "wins": int((hit[mask] & ~old_hits[mask]).sum()),
                               "losses": int((~hit[mask] & old_hits[mask]).sum())}
                        for name, (start, end) in PERIODS.items() if (mask := (dates >= start) & (dates < end)).any()}})

    def lift(item: dict, period: str) -> int:
        metrics = item["periods"][period]
        return metrics["hits"] - metrics["current40"]
    winner = max((item for item in recipes if lift(item, "development") >= 0 and lift(item, "selection") > 0),
                 key=lambda item: (lift(item, "selection"), lift(item, "development")), default=None)
    return {"selected": winner, "variants": recipes}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("shards", type=Path, nargs="+")
    args = parser.parse_args()
    events = []
    shard_groups = {}
    for path in args.shards:
        with path.open(encoding="utf-8-sig") as source:
            header = json.loads(next(source))
            key = (header["start"], header["end"], header["shards"], json.dumps(header["sources"]))
            received = shard_groups.setdefault(key, set())
            assert header["shard"] not in received, f"Duplicate shard: {path}"
            received.add(header["shard"])
            events.extend(json.loads(line) for line in source if line.strip())
    assert all(received == set(range(key[2])) for key, received in shard_groups.items()), "Incomplete replay shards"
    assert len(events) == len({(event["market"], event["date"]) for event in events})
    assert all(any(start <= row["date"] < end for row in events) for start, end in PERIODS.values())
    result = {channel: score(events, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
