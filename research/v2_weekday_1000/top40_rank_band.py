"""Learn hit rates per candidate at different ranks within each panel kind."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND, PANELS
from top40_probability_budget import forecast
from top40_transition import PERIODS


def band_ids(probability: np.ndarray, base: np.ndarray, width: int) -> np.ndarray:
    bands = (len(PANELS) + width - 1) // width
    result = np.empty(probability.shape, dtype=int)
    present = np.zeros(probability.shape, dtype=bool)
    present[np.arange(len(base))[:, None], base] = True
    for kind in (1, 2, 3):
        mask = KIND == kind
        ranks = np.argsort(np.argsort(-probability[:, mask], axis=1, kind="stable"), axis=1, kind="stable")
        result[:, mask] = (kind - 1) * 2 * bands + present[:, mask] * bands + ranks // width
    return result


def causal_rates(days: np.ndarray, counts: np.ndarray, hits: np.ndarray, span: int) -> np.ndarray:
    result = np.empty(counts.shape, dtype=float)
    for day in np.unique(days):
        past = (days < day) & (days >= day - span)
        result[days == day] = (hits[past].sum(axis=0) + 2) / (counts[past].sum(axis=0) + 440)
    return result


def compare(events: list[dict], channel: str) -> dict:
    dates = np.array([event["date"] for event in events])
    days = dates.astype("datetime64[D]").astype(int)
    actual = np.array([event["actual"][channel == "known"] for event in events])
    base = np.array([event[channel]["experts"]["sp30"] for event in events])
    production = (base == actual[:, None]).any(axis=1)
    legacy = np.array([event[channel]["hits"]["merged60"] for event in events], dtype=bool)
    probability = np.array([event[channel]["probabilities"] for event in events])
    rows = np.arange(len(events))
    variants = []
    for width in (5, 10, 20):
        groups = band_ids(probability, base, width)
        size = int(groups.max()) + 1
        exposures = np.stack([np.bincount(row, minlength=size) for row in groups])
        hits = np.eye(size, dtype=int)[groups[rows, actual]]
        for span in (60, 180):
            rates = causal_rates(days, exposures, hits, span)[rows[:, None], groups]
            for strength in (0.25, 0.75):
                score = (1 - strength) * np.log(probability) + strength * np.log(rates)
                for keep in (10, 24, 32):
                    picked = (forecast(score, base, keep) == actual[:, None]).any(axis=1)
                    periods = {}
                    for name, (start, end) in PERIODS.items():
                        block = (dates >= start) & (dates < end)
                        assert block.any()
                        periods[name] = {"draws": int(block.sum()), "hits": int((picked & block).sum()),
                                         "current40": int((production & block).sum()), "old60": int((legacy & block).sum()),
                                         "wins_vs60": int((picked & ~legacy & block).sum()), "losses_vs60": int((~picked & legacy & block).sum())}
                    variants.append(dict(width=width, span=span, strength=strength, keep=keep, periods=periods))

    def gain(recipe, period):
        result = recipe["periods"][period]
        return result["hits"] - result["current40"]

    good = [recipe for recipe in variants if gain(recipe, "development") >= 0 and gain(recipe, "selection") > 0]
    return {"selected": max(good, key=lambda recipe: gain(recipe, "selection"), default=None), "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as stream:
            next(stream)
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert len(rows) == len({(row["market"], row["date"]) for row in rows})
    result = {channel: compare(rows, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
