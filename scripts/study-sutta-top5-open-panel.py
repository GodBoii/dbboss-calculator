"""Measure the marginal value of full Open-panel structure for Close Sutta."""

import argparse
import csv
import gzip
import itertools
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
STUDY = CONTEXT["STUDY"]
PANELS = tuple("".join(map(str, digits))
               for digits in itertools.combinations_with_replacement((*range(1, 10), 0), 3))
PANEL_INDEX = {panel: i for i, panel in enumerate(PANELS)}
DIGITS = np.array([[int(digit) for digit in panel] for panel in PANELS])
SUMS = DIGITS.sum(axis=1) % 10
MASK = np.array([[int(digit in digits) for digit in range(10)] for digits in DIGITS])
KINDS = MASK.sum(axis=1)
SHARED_DIGITS = MASK @ MASK.T
SAME_SUM = SUMS[:, None] == SUMS
SAME_KIND = KINDS[:, None] == KINDS


def read_panels(paths: list[Path]) -> tuple[np.ndarray, dict]:
    rows = {}
    for path in paths:
        with gzip.open(path, "rt", newline="", encoding="utf-8") as source:
            for row in csv.DictReader(source):
                key = row["market"], row["date"]
                pair = PANEL_INDEX[row["open"]], PANEL_INDEX[row["close"]]
                if rows.setdefault(key, pair) != pair:
                    raise ValueError(f"Repeated sources disagree on {key}.")
    return np.array([(date.fromisoformat(day).toordinal(), opened, closed)
                     for (_, day), (opened, closed) in sorted(rows.items())]), rows


def rate(labels: np.ndarray, weights: np.ndarray, prior: np.ndarray, strength: float) -> np.ndarray:
    return (np.bincount(labels, weights=weights, minlength=10) + strength * prior) / (weights.sum() + strength)


def specialist(history: np.ndarray, open_panel: int, target_day: int) -> tuple[np.ndarray, ...]:
    prior = history[(history[:, 0] < target_day) & (history[:, 0] >= target_day - 730)]
    observed = prior[:, 1]
    closes = SUMS[prior[:, 2]]
    uniform = np.full(10, 0.1)
    marginal = rate(closes, np.ones(len(prior)), uniform, 50)
    by_sutta = rate(closes, SAME_SUM[open_panel, observed], marginal, 80)
    by_kind = rate(closes, SAME_SUM[open_panel, observed] & SAME_KIND[open_panel, observed], by_sutta, 80)
    shared = SHARED_DIGITS[open_panel, observed]
    neighborhood = (0.25 * (shared == 1) + (shared == 2) + 2 * (shared == 3))
    by_neighbors = rate(closes, SAME_SUM[open_panel, observed] * neighborhood, by_sutta, 80)
    by_panel = rate(closes, observed == open_panel, by_neighbors, 80)
    return by_sutta, by_kind, by_neighbors, by_panel


def study(rows: list[dict], history: np.ndarray, panels: dict) -> dict:
    forecasts = {name: [] for name in ("sutta_only", "sutta_and_kind", "sutta_and_overlap", "exact_panel",
                                       "v2_plus_kind", "v2_plus_overlap", "v2_plus_exact_panel",
                                       "retain_before_open", "v2_plus_before_open")}
    for row in rows:
        day = date.fromisoformat(row["date"]).toordinal()
        opened, closed = panels[row["market"], row["date"]]
        if row["actual"] != [SUMS[opened], SUMS[closed]]:
            raise ValueError(f"Replay and chart disagree on {row['market']} {row['date']}.")
        baseline = STUDY["ranked_scores"](row["v2"][2])
        before_open = STUDY["ranked_scores"](row["v2"][1])
        sutta, kind, overlap, panel = specialist(history, opened, day)
        for name, scores in zip(
            forecasts, (sutta, kind, overlap, panel,
                        STUDY["rank_blend"](baseline, kind, 0.25),
                        STUDY["rank_blend"](baseline, overlap, 0.25),
                        STUDY["rank_blend"](baseline, panel, 0.25),
                        before_open,
                        0.75 * baseline + 0.25 * before_open),
        ):
            forecasts[name].append(scores)
    labels = np.array([row["actual"][1] for row in rows])
    results = {name: CONTEXT["compare"](rows, labels, np.stack(scores), 2)
               for name, scores in forecasts.items()}
    return {"selection": STUDY["select_candidate"](results), "scores": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--charts", type=Path, nargs="+", required=True)
    parser.add_argument("--replays", type=Path, nargs="+", required=True)
    args = parser.parse_args()
    history, panels = read_panels(args.charts)
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and date.")
    print(json.dumps(study(rows, history, panels), indent=2))


if __name__ == "__main__":
    main()
