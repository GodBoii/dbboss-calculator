"""Compare dated expert weighting of the structural and offset Close forecasts."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


STRUCTURE = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-structural.py")))
STUDY = STRUCTURE["STUDY"]
SUMMARIZE = STRUCTURE["SUMMARIZE"]


def weighted_forecasts(weeks: np.ndarray, ranks: np.ndarray, hits: np.ndarray, decay: float) -> np.ndarray:
    reward = np.zeros(ranks.shape[1])
    predictions = np.empty_like(ranks[:, 0])
    previous = None
    for week in np.unique(weeks):
        current = weeks == week
        if previous is not None:
            reward *= decay ** (week - previous)
        weight = np.exp((reward - reward.max()) / 10)
        predictions[current] = np.average(ranks[current], axis=1, weights=weight)
        reward += (hits[current] - hits[current, :1]).sum(axis=0)
        previous = week
    return predictions


def study(rows: list[dict], chart: Path) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market-date.")
    panels = STRUCTURE["load_history"](chart)
    digits = STUDY["read_charts"](chart)
    update = STRUCTURE["FINALISTS"]["UPDATE"]
    one = update["BLEND"]["one_draw_offsets"](rows, digits)
    seven = update["LAGS"]["offset_ranks"](digits, rows, 2, lags=(7,))[7]
    base = np.stack([STUDY["ranked_scores"](row["v2"][1]) for row in rows])
    offset = np.stack([STUDY["rank_blend"](prior, score, 1) for prior, score in zip(base, (one + seven) / 2)])
    structural = []
    for row, prior in zip(rows, base):
        day = date.fromisoformat(row["date"]).toordinal()
        estimate = STRUCTURE["predict"](panels, row["market"], day, 1)
        structural.append(STUDY["rank_blend"](prior, estimate[0], 0.5) if estimate is not None else prior)
    ranks = np.stack((base, offset, np.stack(structural)), axis=1)
    labels = np.array([row["actual"][1] for row in rows])
    weeks = np.array([(date.fromisoformat(row["date"]).toordinal() - 1) // 7 for row in rows])
    expert_picks = np.array([[STUDY["top_five"](scores, prior) for scores in experts]
                             for experts, prior in zip(ranks, base)])
    hits = (expert_picks == labels[:, None, None]).any(axis=2).astype(int)
    policies = {name: expert_picks[:, i] for i, name in enumerate(("v2", "offset", "structural"))}
    for decay in (0.85, 1.0):
        policy = weighted_forecasts(weeks, ranks, hits, decay)
        policies[f"weekly_decay_{decay}"] = np.array([STUDY["top_five"](score, prior) for score, prior in zip(policy, base)])
    result = {}
    for name, (start, end) in {"combined": ("2025-01-01", "2026-11-26"),
                                "2025": ("2025-01-01", "2025-12-31"),
                                "2026": ("2026-01-01", "2026-11-26")}.items():
        mask = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, keep in zip(rows, mask) if keep]
        if selected:
            result[name] = {policy: SUMMARIZE(selected, policies["v2"][mask], picks[mask], labels[mask])
                            for policy, picks in policies.items()}
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    print(json.dumps(study(rows, args.chart), indent=2))


if __name__ == "__main__":
    main()
