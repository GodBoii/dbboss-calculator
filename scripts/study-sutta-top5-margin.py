"""Test a full-coverage Close policy driven by prior forecast margins."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
BLEND = runpy.run_path(str(HERE / "study-sutta-top5-close-combination.py"))
STUDY, LAGS = BLEND["STUDY"], BLEND["LAGS"]
PERIODS = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))["PERIODS"]


def above_recent_median(days: np.ndarray, feature: np.ndarray) -> np.ndarray:
    """Use previous dates only. A short history keeps the production forecast."""
    use = np.zeros(len(days), dtype=bool)
    for day in np.unique(days):
        history = feature[(days < day) & (days >= day - 90)]
        if len(history) >= 60:
            today = days == day
            use[today] = feature[today] > np.median(history)
    return use


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market-date.")
    days = np.array([date.fromisoformat(row["date"]).toordinal() for row in rows])
    after = (BLEND["one_draw_offsets"](rows, charts) + LAGS["offset_ranks"](charts, rows, 2, lags=(7,))[7]) / 2
    before = np.array([[digit for digit, _ in row["v2"][1][:5]] for row in rows])
    proposed = np.array([STUDY["top_five"](scores, STUDY["ranked_scores"](row["v2"][1]))
                         for scores, row in zip(after, rows)])
    actual = np.array([row["actual"][1] for row in rows])
    ordered = np.sort(after, axis=1)
    candidate_margin = ordered[:, 5] - ordered[:, 4]
    advantage = (np.take_along_axis(after, proposed, axis=1) - np.take_along_axis(after, before, axis=1)).sum(axis=1)
    weak_v2 = -np.array([row["v2"][1][4][1] - row["v2"][1][5][1] for row in rows])
    use_gap = above_recent_median(days, candidate_margin)
    use_advantage = above_recent_median(days, advantage)
    use_weak_v2 = above_recent_median(days, weak_v2)
    routes = {
        "fixed_blend": np.ones(len(rows), dtype=bool),
        "challenger_margin": use_gap,
        "challenger_set_advantage": use_advantage,
        "weak_v2_margin": use_weak_v2,
        "both_margin_tests": use_weak_v2 & use_gap,
    }
    scores = {}
    periods = {"combined": ("2025-07-01", "2026-12-01"), "2025_q3": ("2025-07-01", "2025-09-30"),
               "2025_q4": ("2025-10-01", "2025-12-31"), **PERIODS}
    for period, (start, end) in periods.items():
        mask = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, use in zip(rows, mask) if use]
        if selected:
            scores[period] = {}
            for name, chosen in routes.items():
                routed = np.where(chosen[mask, None], proposed[mask], before[mask])
                scores[period][name] = {"routed": int(chosen[mask].sum()), **BLEND["EARLIER"]["summarize"](
                    selected, before[mask], routed, actual[mask])}
    return scores


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
