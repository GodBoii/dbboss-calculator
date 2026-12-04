"""Fit a conditional panel ranker on outcomes near the Top 40 cutoff."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp

from study import BITS, KIND, PANELS, SUTTA
from top40_transition import PERIODS


EXPERTS = ("proportional40", "sp26", "full40", "local", "recent", "pooled", "localBlend", "recentBlend")


def ranks(order: list[int]) -> np.ndarray:
    result = np.zeros(len(PANELS))
    result[order] = np.arange(40, 0, -1) / 40
    return result


def inputs(event: dict, channel: str) -> tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    experts = event[channel]["experts"]
    base = np.array(experts["sp30"])
    vectors = [ranks(experts[name]) for name in EXPERTS]
    alternatives = [experts[name] for name in EXPERTS]
    if channel == "known":
        before = event["close"]["experts"]
        unconditioned = before.get("fitted40", before["full40"])
        conditioned = experts.get("fitted40", experts["full40"])
        alternatives.extend((unconditioned, conditioned))
        opened = event["actual"][0]
        overlap = BITS @ BITS[opened]
        vectors.extend((ranks(unconditioned), ranks(conditioned), (overlap == 0), (overlap >= 2),
                        SUTTA == SUTTA[opened], KIND == KIND[opened]))
    vectors.extend((ranks(base.tolist()), KIND == 2, KIND == 1))
    eligible = np.zeros(len(PANELS), dtype=bool)
    eligible[np.concatenate([base, *alternatives])] = True
    return np.stack(vectors, axis=1), eligible, base, event["actual"][channel == "known"]


def fit(features: np.ndarray, eligible: np.ndarray, actual: np.ndarray, ridge: float) -> np.ndarray:
    n = len(features)
    assert n > 0 and np.all(eligible[np.arange(n), actual])
    observed = features[np.arange(n), actual].mean(axis=0)

    def loss(weights: np.ndarray) -> tuple[float, np.ndarray]:
        logits = np.where(eligible, features @ weights, -np.inf)
        norm = logsumexp(logits, axis=1)
        probabilities = np.exp(logits - norm[:, None])
        expected = np.einsum("ni,nij->j", probabilities, features) / n
        return float(norm.mean() - observed @ weights + ridge / 2 * (weights @ weights)), expected - observed + ridge * weights

    result = minimize(loss, np.zeros(features.shape[-1]), jac=True, method="L-BFGS-B")
    if not result.success:
        raise RuntimeError(result.message)
    return result.x


def shortlist(scores: np.ndarray, eligible: np.ndarray, base: np.ndarray, keep: int) -> np.ndarray:
    order = np.argsort(-np.where(eligible, scores, -np.inf), axis=1, kind="stable")
    picks = np.concatenate((base[:, :keep], order[:, :40 - keep]), axis=1)
    assert np.all(np.diff(np.sort(picks, axis=1), axis=1) != 0)
    return picks


def evaluate(events: list[dict], channel: str) -> dict:
    feature_rows, eligible_rows, base_rows, targets = zip(*(inputs(row, channel) for row in events), strict=True)
    x = np.array(feature_rows)
    base = np.array(base_rows)
    actual = np.array(targets)
    row_index = np.arange(len(events))
    dates = np.array([row["date"] for row in events])
    baseline = (base == actual[:, None]).any(axis=1)
    assert np.array_equal(baseline, np.array([row[channel]["hits"]["sp30"] for row in events]))
    variants = []
    for keep in (24, 28, 32, 36):
        eligible = np.array(eligible_rows)
        eligible[row_index[:, None], base[:, :keep]] = False
        train = (dates < "2026-09-01") & eligible[row_index, actual]
        anchor = np.zeros(eligible.shape)
        anchor[row_index[:, None], base] = np.arange(40, 0, -1) / 40
        for ridge in (0.03, 0.3):
            weights = fit(x[train], eligible[train], actual[train], ridge)
            learned = x @ weights
            for strength in (0.25, 0.5, 1.0):
                picks = shortlist(anchor + strength * learned, eligible, base, keep)
                won = (picks == actual[:, None]).any(axis=1)
                variants.append({"keep": keep, "ridge": ridge, "strength": strength, "fit_draws": int(train.sum()),
                                 "weights": weights.tolist(), "periods": {
                    name: {"n": int(mask.sum()), "baseline": int(baseline[mask].sum()), "candidate": int(won[mask].sum()),
                           "wins": int((won[mask] & ~baseline[mask]).sum()), "losses": int((~won[mask] & baseline[mask]).sum())}
                    for name, (start, end) in PERIODS.items() if (mask := (dates >= start) & (dates < end)).any()
                }})
    def gain(item: dict) -> int:
        counts = item["periods"]["selection"]
        return counts["wins"] - counts["losses"]
    selected = max((item for item in variants if gain(item) > 0), key=lambda item: (gain(item), item["keep"]), default=None)
    return {"selected": selected, "variants": variants}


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
    assert len(events) == len({(event["date"], event["market"]) for event in events})
    result = {channel: evaluate(events, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
