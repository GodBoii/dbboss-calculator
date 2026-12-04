"""Replay Sutta allocation and diminishing returns at the 40-panel budget."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import PANELS, SUTTA
from top40_transition import PERIODS


def earlier_sutta_weights(days: np.ndarray, markets: np.ndarray, digits: np.ndarray, window: int) -> np.ndarray:
    output = np.empty((len(days), 10))
    for day in np.unique(days):
        prior = (days < day) & (days >= day - window)
        today = days == day
        aggregate = np.bincount(digits[prior], minlength=10)
        pooled = (aggregate + 10) / (aggregate.sum() + 100)
        for market in np.unique(markets[today]):
            local = np.bincount(digits[prior & (markets == market)], minlength=10)
            output[today & (markets == market)] = (local + 80 * pooled) / (local.sum() + 80)
    return output


def diversify(base: np.ndarray, scores: np.ndarray, keep: int, penalty: float) -> np.ndarray:
    assert scores.shape == (len(base), len(PANELS))
    chosen = np.full((len(base), 40), -1)
    chosen[:, :keep] = base[:, :keep]
    rows = np.arange(len(base))
    scores = scores.copy()
    used = np.zeros((len(base), 10), dtype=int)
    for panel in base[:, :keep].T:
        used[rows, SUTTA[panel]] += 1
        scores[rows, panel] = -np.inf
    for slot in range(keep, 40):
        rank = scores - penalty * used[:, SUTTA]
        panel = rank.argmax(axis=1)
        assert np.all(np.isfinite(rank[rows, panel]))
        chosen[:, slot] = panel
        used[rows, SUTTA[panel]] += 1
        scores[rows, panel] = -np.inf
    return chosen


def run(events: list[dict], channel: str) -> dict:
    days = np.array([row["date"] for row in events])
    ordinals = days.astype("datetime64[D]").astype(int)
    markets = np.array([row["market"] for row in events])
    actual = np.array([row["actual"][channel == "known"] for row in events])
    base = np.array([row[channel]["experts"]["sp30"] for row in events])
    assert np.array_equal((base == actual[:, None]).any(axis=1), [row[channel]["hits"]["sp30"] for row in events])
    base_hits = (base == actual[:, None]).any(axis=1)
    rows = np.arange(len(events))
    scores = np.full((len(events), len(PANELS)), -np.inf)
    for i, row in enumerate(events):
        experts = row[channel]["experts"]
        order = list(dict.fromkeys(experts["sp30"] + experts["full40"] + experts["proportional40"] + experts["localBlend"]))
        scores[i, order] = -np.arange(len(order)) / 40

    def summarize(hits: np.ndarray) -> dict:
        return {name: {"n": int(mask.sum()), "baseline": int(base_hits[mask].sum()), "hits": int(hits[mask].sum()),
                       "wins": int((hits[mask] & ~base_hits[mask]).sum()), "losses": int((~hits[mask] & base_hits[mask]).sum())}
                for name, (start, end) in PERIODS.items() if (mask := (days >= start) & (days < end)).any()}

    variants = []
    for window in (0, 45, 120):
        mass = 0 if window == 0 else 0.3 * np.log(10 * earlier_sutta_weights(ordinals, markets, SUTTA[actual], window)[:, SUTTA])
        for keep in (10, 24, 32, 36):
            for penalty in (0.025, 0.05, 0.1):
                picks = diversify(base, scores + mass, keep, penalty)
                assert np.all(np.diff(np.sort(picks, axis=1), axis=1) != 0)
                hits = (picks == actual[:, None]).any(axis=1)
                variants.append({"window": window, "keep": keep, "penalty": penalty, "periods": summarize(hits)})

    def gain(item: dict, period: str) -> int:
        counts = item["periods"][period]
        return counts["wins"] - counts["losses"]

    finalists = (item for item in variants if gain(item, "development") >= 0 and gain(item, "selection") > 0)
    selected = max(finalists, key=lambda item: (gain(item, "selection"), item["keep"]), default=None)
    baseline_counts = np.array([np.bincount(row, minlength=10) for row in SUTTA[base]])
    missing = baseline_counts[rows, SUTTA[actual]] == 0
    return {"baseline_distinct_suttas_mean": float(np.count_nonzero(baseline_counts, axis=1).mean()),
            "actual_sutta_missing": {name: int(missing[(days >= start) & (days < end)].sum())
                                     for name, (start, end) in PERIODS.items()},
            "selected": selected, "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as source:
            next(source)
            events.extend(json.loads(line) for line in source if line.strip())
    assert len(events) == len({(row["market"], row["date"]) for row in events})
    assert all(any(start <= row["date"] < end for row in events) for start, end in PERIODS.values())
    result = {channel: run(events, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
