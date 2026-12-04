"""Measure shortlist headroom and calibrate vote agreement on earlier draws."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import KIND, PANELS
from top40_transition import PERIODS


NAMES = ("sp30", "full40", "proportional40", "local", "recent", "pooled", "localBlend", "recentBlend")
PANEL_COUNT = len(PANELS)


def evidence(row: dict, channel: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    experts = row[channel]["experts"]
    baseline = np.array(experts["sp30"])
    lists = [experts[name] for name in NAMES]
    if channel == "known":
        before = row["close"]["experts"]
        lists.append(before.get("fitted40", before["full40"]))
        lists.append(experts.get("fitted40", experts["full40"]))
    votes = np.bincount(np.concatenate(lists), minlength=PANEL_COUNT)
    base_slot = np.full(PANEL_COUNT, 3)
    base_slot[baseline] = np.repeat([0, 1, 2], [10, 20, 10])
    groups = (base_slot * 3 + KIND - 1) * 4 + np.minimum(votes, 3)
    return baseline, votes, groups


def earlier_vote_rates(days: np.ndarray, totals: np.ndarray, success: np.ndarray, window: int) -> np.ndarray:
    rates = np.zeros(totals.shape)
    for day in np.unique(days):
        prior = (days < day) & (days >= day - window)
        # Two uniform hits per 440 panel opportunities.
        rates[days == day] = (success[prior].sum(axis=0) + 2) / (totals[prior].sum(axis=0) + 440)
    return rates


def rank_votes(events: list[dict], channel: str) -> dict:
    predictions = [evidence(row, channel) for row in events]
    baselines, votes, groups = map(np.array, zip(*predictions, strict=True))
    actual = np.array([row["actual"][channel == "known"] for row in events])
    dates = np.array([row["date"] for row in events])
    rows = np.arange(len(events))
    base_hits = (baselines == actual[:, None]).any(axis=1)
    assert np.array_equal(base_hits, [row[channel]["hits"]["sp30"] for row in events])
    union_hits = votes[rows, actual] > 0
    totals = np.array([np.bincount(group, minlength=48) for group in groups])
    success = np.eye(48, dtype=int)[groups[rows, actual]]
    holdout = {}
    variants = []
    days = dates.astype("datetime64[D]").astype(int)
    base_rank = np.full(votes.shape, 40)
    base_rank[rows[:, None], baselines] = np.arange(40)
    for window in (45, 90, 180):
        weights = earlier_vote_rates(days, totals, success, window)
        probabilities = weights[rows[:, None], groups]
        for keep in (0, 24, 32, 36):
            for blend in (0.5, 1.0):
                reward = np.log(probabilities * PANEL_COUNT) * blend - base_rank / 40
                reward[base_rank < keep] = np.inf
                # Use production rank for ties, including protected slots.
                order = np.lexsort((np.broadcast_to(np.arange(PANEL_COUNT), reward.shape), base_rank, -reward), axis=1)
                hits = (order[:, :40] == actual[:, None]).any(axis=1)
                variants.append({"lookback_days": window, "protected": keep, "weight": blend, "periods": {
                    name: {"n": int(mask.sum()), "base": int(base_hits[mask].sum()), "hit": int(hits[mask].sum()),
                           "wins": int((hits[mask] & ~base_hits[mask]).sum()), "losses": int((~hits[mask] & base_hits[mask]).sum())}
                    for name, (start, end) in PERIODS.items() if (mask := (dates >= start) & (dates < end)).any()
                }})
    for name, (start, end) in PERIODS.items():
        mask = (dates >= start) & (dates < end)
        holdout[name] = {"n": int(mask.sum()), "base_hits": int(base_hits[mask].sum()),
                         "union_hits": int(union_hits[mask].sum()), "extra_reachable": int((union_hits[mask] & ~base_hits[mask]).sum()),
                         "mean_union_size": float((votes[mask] > 0).sum(axis=1).mean())}

    def gain(config: dict, period: str) -> int:
        counts = config["periods"][period]
        return counts["wins"] - counts["losses"]
    eligible = [item for item in variants if gain(item, "development") >= 0 and gain(item, "selection") > 0]
    selected = max(eligible, key=lambda item: (gain(item, "selection"), item["protected"]), default=None)
    return {"coverage": holdout, "selected": selected, "variants": variants}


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
    data = {channel: rank_votes(events, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
