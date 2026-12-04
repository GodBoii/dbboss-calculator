"""Test applying new Open evidence to the one- and seven-draw Close blend."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
BLEND = runpy.run_path(str(HERE / "study-sutta-top5-close-combination.py"))
PERIODS = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))["PERIODS"]
STUDY, LAGS, EARLIER = BLEND["STUDY"], BLEND["LAGS"], BLEND["EARLIER"]


def open_lift(charts: dict, rows: list[dict]) -> np.ndarray:
    pooled = np.concatenate(list(charts.values()))
    result = []
    for row in rows:
        target = date.fromisoformat(row["date"]).toordinal()
        prior = pooled[(pooled[:, 0] < target) & (pooled[:, 0] >= target - 730)]
        opened = row["actual"][0]
        marginal = STUDY["frequency"](prior[:, 2])
        known = prior[prior[:, 1] == opened, 2]
        counts = np.bincount(known, minlength=10)
        conditional = (counts + 100 * marginal) / (len(known) + 100)
        result.append(np.log(conditional / marginal))
    return np.stack(result)


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(r["date"], r["market"]) for r in rows}) != len(rows):
        raise ValueError("Expected one forecast per market-date.")
    before = np.stack([STUDY["ranked_scores"](row["v2"][1]) for row in rows])
    after = np.stack([STUDY["ranked_scores"](row["v2"][2]) for row in rows])
    one = BLEND["one_draw_offsets"](rows, charts)
    seven = LAGS["offset_ranks"](charts, rows, 2, lags=(7,))[7]
    offsets = (one + seven) / 2
    offset_ranks = np.stack([STUDY["rank_blend"](base, candidate, 1)
                             for base, candidate in zip(before, offsets)])
    lift = open_lift(charts, rows)
    variants = {
        "ignore_open": offsets,
        "half_after_v2": (offset_ranks + after) / 2,
        "quarter_after_v2": 0.75 * offset_ranks + 0.25 * after,
        "v2_rank_update": offset_ranks + 0.5 * (after - before),
        "pooled_open_update": np.log(offsets) + 0.25 * lift,
        "small_pooled_open_update": np.log(offsets) + 0.10 * lift,
    }
    picks = {name: np.array([STUDY["top_five"](scores, base)
                             for scores, base in zip(values, before if name == "ignore_open" else after)])
             for name, values in variants.items()}
    baseline = np.array([STUDY["top_five"](scores) for scores in after])
    actual = np.array([row["actual"][1] for row in rows])
    results = {}
    for name, (start, end) in PERIODS.items():
        mask = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, include in zip(rows, mask) if include]
        if selected:
            results[name] = {
                "against_v2_after_open": {model: EARLIER["summarize"](selected, baseline[mask], rank[mask], actual[mask])
                                          for model, rank in picks.items()},
                "against_ignoring_open": {model: EARLIER["summarize"](selected, picks["ignore_open"][mask],
                                                                    rank[mask], actual[mask])
                                          for model, rank in picks.items() if model != "ignore_open"},
            }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
