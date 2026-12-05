"""Train on winner-versus-cutoff comparisons and score against legacy Top 60."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

from study import BITS, KIND, PANELS, SUTTA
from top40_learned_cutoff import ranks, shortlist
from top40_transition import PERIODS


def cutoff_features(row: dict, channel: str) -> tuple[np.ndarray, np.ndarray, int]:
    forecast = row[channel]
    experts = forecast["experts"]
    base = np.array(experts["sp30"])
    log_mass = np.log(np.array(forecast["probabilities"]) * len(PANELS))
    features = [log_mass, ranks(experts["sp30"]), ranks(experts["sp15"]), ranks(experts["localBlend"]),
                ranks(experts["recentBlend"]), KIND == 2, KIND == 1]
    if channel == "known":
        open_panel = row["actual"][0]
        before = np.log(np.array(row["close"]["probabilities"]) * len(PANELS))
        features.extend((before, SUTTA == SUTTA[open_panel], (BITS @ BITS[open_panel]) >= 2))
    return np.stack(features, axis=1), base, row["actual"][channel == "known"]


def fit_margin(differences: np.ndarray, anchor: np.ndarray, ridge: float) -> np.ndarray:
    def loss(weights: np.ndarray) -> tuple[float, np.ndarray]:
        margin = anchor + differences @ weights
        return (float(np.logaddexp(0, -margin).mean() + ridge / 2 * (weights @ weights)),
                -differences.T @ expit(-margin) / len(margin) + ridge * weights)

    result = minimize(loss, np.zeros(differences.shape[1]), jac=True, method="L-BFGS-B")
    if not result.success:
        raise RuntimeError(result.message)
    return result.x


def evaluate(events: list[dict], channel: str) -> dict:
    features, lists, target = zip(*(cutoff_features(row, channel) for row in events), strict=True)
    x, base, actual = np.array(features), np.array(lists), np.array(target)
    dates = np.array([row["date"] for row in events])
    rows = np.arange(len(events))
    train = dates < "2026-09-01"
    old = np.array([row[channel]["hits"]["merged60"] for row in events], dtype=bool)
    current = (base == actual[:, None]).any(axis=1)
    assert np.array_equal(current, [row[channel]["hits"]["sp30"] for row in events])
    variants = []
    for keep in (10, 24, 32):
        protected = np.zeros((len(rows), len(PANELS)), dtype=bool)
        protected[rows[:, None], base[:, :keep]] = True
        eligible = train & ~protected[rows, actual]
        for source in ("production_rank", "raw_probability"):
            anchor = x[:, :, 1].copy() if source == "production_rank" else x[:, :, 0].copy()
            cutoff = np.argsort(-np.where(protected, -np.inf, anchor), axis=1, kind="stable")[:, 40 - keep - 1:52 - keep]
            usable = cutoff != actual[:, None]
            scale = x[eligible].std(axis=(0, 1)).clip(0.05)
            differences = (x[rows, actual][:, None, :] - x[rows[:, None], cutoff]) / scale
            margin = anchor[rows, actual][:, None] - anchor[rows[:, None], cutoff]
            for ridge in (0.1, 1.0):
                take = eligible[:, None] & usable
                weights = fit_margin(differences[take], margin[take], ridge)
                for strength in (0.25, 0.5, 1.0):
                    score = anchor + strength * ((x / scale) @ weights)
                    picks = shortlist(score, ~protected, base, keep)
                    hit = (picks == actual[:, None]).any(axis=1)
                    variants.append({"keep": keep, "anchor": source, "ridge": ridge, "strength": strength,
                                     "weights": (weights / scale).tolist(), "periods": {
                        name: {"draws": int(mask.sum()), "hits": int(hit[mask].sum()), "current40": int(current[mask].sum()),
                               "old60": int(old[mask].sum()), "wins": int((hit[mask] & ~old[mask]).sum()),
                               "losses": int((~hit[mask] & old[mask]).sum())}
                        for name, (start, end) in PERIODS.items() if (mask := (dates >= start) & (dates < end)).any()}})

    def gain(variant: dict, period: str) -> int:
        result = variant["periods"][period]
        return result["hits"] - result["current40"]
    winner = max((v for v in variants if gain(v, "development") >= 0 and gain(v, "selection") > 0),
                 key=lambda v: (gain(v, "selection"), gain(v, "development")), default=None)
    return {"selected": winner, "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("shards", type=Path, nargs="+")
    args = parser.parse_args()
    events = []
    for ledger in args.shards:
        with ledger.open(encoding="utf-8-sig") as source:
            next(source)
            events.extend(json.loads(line) for line in source if line.strip())
    assert len(events) == len({(event["market"], event["date"]) for event in events})
    assert all(any(start <= row["date"] < end for row in events) for start, end in PERIODS.values())
    report = {channel: evaluate(events, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
