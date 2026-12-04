"""Evaluate modulo-ten links over several prior complete draws."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
STUDY = CONTEXT["STUDY"]
LAGS = (1, 2, 3, 5, 7)
MIXTURE_WEIGHTS = (4, 3, 2, 1, 1)


def transitions(history: np.ndarray, side: int, other_side: int, lag: int) -> np.ndarray:
    offsets = (history[lag:, side] - history[:-lag, other_side]) % 10
    return np.column_stack((history[lag:, 0], offsets))


def offset_ranks(charts: dict, rows: list[dict], side: int, *,
                 pool: dict | None = None, lags: tuple[int, ...] = LAGS) -> dict[int, np.ndarray]:
    model = {}
    sources = charts if pool is None else pool
    for lag in lags:
        pooled = {}
        for reference in (side, 3 - side):
            pooled[reference] = np.concatenate([transitions(history, side, reference, lag)
                                                for history in sources.values()])
        predictions = []
        for row in rows:
            day = date.fromisoformat(row["date"]).toordinal()
            chart = charts[row["market"]]
            local = chart[(chart[:, 0] < day) & (chart[:, 0] >= day - 730)]
            pieces = []
            for reference, all_pairs in pooled.items():
                recent = all_pairs[(all_pairs[:, 0] >= day - 730) & (all_pairs[:, 0] < day), 1]
                prior = STUDY["frequency"](recent)
                local_pairs = transitions(local, side, reference, lag)[:, 1]
                counts = np.bincount(local_pairs, minlength=10)
                smoothed = (counts + 500 * prior) / (len(local_pairs) + 500)
                pieces.append(np.roll(smoothed, local[-lag, reference]))
            predictions.append(0.75 * pieces[0] + 0.25 * pieces[1])
        model[lag] = np.array(predictions)
    return model


def choose_by_week(rows: list[dict], labels: np.ndarray, rankers: np.ndarray) -> np.ndarray:
    """Update each expert by the mean hit reward only after the entire week."""
    weeks = np.array([(date.fromisoformat(row["date"]).toordinal() - 1) // 7 for row in rows])
    gains = np.zeros(rankers.shape[1])
    combined = np.empty((len(rows), 10))
    for week in np.unique(weeks):
        eligible = weeks == week
        weights = np.exp(gains - gains.max())
        combined[eligible] = np.average(rankers[eligible], axis=1, weights=weights)
        # Calculate the five-pick payoff for every expert on each draw.
        selected = rankers[eligible]
        tie_break = np.broadcast_to(-selected[:, :1, :], selected.shape)
        top = np.lexsort((tie_break, -selected), axis=2)[:, :, :5]
        reward = (top == labels[eligible][:, None, None]).any(axis=2).mean(axis=0)
        gains = 0.95 * gains + 0.25 * (reward - reward[0])
    return combined


def study(rows: list[dict], charts: dict) -> dict:
    offsets = {side: offset_ranks(charts, rows, side) for side in (1, 2)}
    scores = {}
    for i, channel in enumerate(CONTEXT["CHANNELS"]):
        side = 1 if i == 0 else 2
        base = np.stack([STUDY["ranked_scores"](row["v2"][i]) for row in rows])
        actual = np.array([row["actual"][side - 1] for row in rows])
        rankers = {f"lag_{lag}": probability for lag, probability in offsets[side].items()}
        mixture = np.average(list(offsets[side].values()), axis=0, weights=MIXTURE_WEIGHTS)
        rankers["lag_mixture"] = mixture
        rankers["rank_blend"] = np.stack([STUDY["rank_blend"](v2, candidate, 0.5)
                                          for v2, candidate in zip(base, mixture)])
        blend_candidates = [np.stack([STUDY["rank_blend"](v2, candidate, 0.5)
                                      for v2, candidate in zip(base, probability)])
                            for probability in offsets[side].values()]
        rankers["weekly_expert_weights"] = choose_by_week(
            rows, actual, np.stack([base, *blend_candidates], axis=1))
        scores[channel] = {name: CONTEXT["compare"](rows, actual, estimates, i)
                           for name, estimates in rankers.items()}
    return {"selection": {name: STUDY["select_candidate"](models) for name, models in scores.items()},
            "scores": scores}


def earlier_check(rows: list[dict], charts: dict) -> dict:
    result = {"n": len(rows), "markets": sorted({row["market"] for row in rows})}
    for channel, method in enumerate(("lag_mixture", "lag_7")):
        estimates = offset_ranks(charts, rows, channel + 1)
        pick = (np.average(list(estimates.values()), axis=0, weights=MIXTURE_WEIGHTS)
                if channel == 0 else estimates[7])
        v2_hits = hits = 0
        for row, scores in zip(rows, pick):
            base = STUDY["ranked_scores"](row["v2"][channel])
            actual = row["actual"][channel]
            v2_hits += STUDY["hit"](base, actual)
            hits += STUDY["hit"](scores, actual, base)
        result[CONTEXT["CHANNELS"][channel]] = {"method": method, "v2_hits": v2_hits, "hits": hits}
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    parser.add_argument("--earlier-check", action="store_true")
    args = parser.parse_args()
    rows = []
    for file in args.replays:
        with file.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and forecast date.")
    charts = STUDY["read_charts"](args.chart)
    result = earlier_check(rows, charts) if args.earlier_check else study(rows, charts)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
