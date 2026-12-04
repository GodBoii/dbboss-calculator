"""Test fixed blends of the one-draw and seventh-draw Close offset rules."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


EARLIER = runpy.run_path(str(Path(__file__).with_name("verify-sutta-top5-earlier.py")))
LAGS, STUDY = EARLIER["LAGS"], EARLIER["STUDY"]


def one_draw_offsets(rows: list[dict], charts: dict, pool: dict | None = None) -> np.ndarray:
    transitions = STUDY["pooled_transitions"](charts if pool is None else pool)
    predictions = []
    for row in rows:
        day = date.fromisoformat(row["date"]).toordinal()
        eligible = transitions[(transitions[:, 0] >= day - 730) & (transitions[:, 0] < day)]
        local = charts[row["market"]]
        _, opened, closed = local[local[:, 0] < day][-1]
        same = np.roll(STUDY["frequency"](eligible[:, 3]), closed)
        other = np.roll(STUDY["frequency"](eligible[:, 4]), opened)
        predictions.append(0.75 * same + 0.25 * other)
    return np.stack(predictions)


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market-date.")
    one = one_draw_offsets(rows, charts)
    seven = LAGS["offset_ranks"](charts, rows, 2)[7]
    baseline = np.array([[digit for digit, _ in row["v2"][1][:5]] for row in rows])
    tie_break = [STUDY["ranked_scores"](row["v2"][1]) for row in rows]
    labels = np.array([row["actual"][1] for row in rows])
    variants = {"one_draw": one, "seven_draw": seven}
    variants.update({f"seven_weight_{weight}": weight * seven + (1 - weight) * one
                     for weight in (0.25, 0.5, 0.75)})
    picks = {name: np.array([STUDY["top_five"](scores, base) for scores, base in zip(values, tie_break)])
             for name, values in variants.items()}
    results = {}
    for name, (start, end) in {
        "all": ("2026-01-01", "2026-12-01"),
        "earlier": ("2026-01-01", "2026-03-31"),
        "development": ("2026-04-01", "2026-08-31"),
        "validation": ("2026-09-01", "2026-10-31"),
        "late": ("2026-11-01", "2026-11-26"),
        "extension": ("2026-11-27", "2026-12-01"),
    }.items():
        mask = np.array([start <= row["date"] <= end for row in rows])
        selected = [row for row, include in zip(rows, mask) if include]
        if not selected:
            continue
        results[name] = {"against_v2": {
            variant: EARLIER["summarize"](selected, baseline[mask], forecast[mask], labels[mask])
            for variant, forecast in picks.items()},
            "seven_vs_one": EARLIER["summarize"](
                selected, picks["one_draw"][mask], picks["seven_draw"][mask], labels[mask]),
        }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    print(json.dumps(study(rows, STUDY["read_charts"](args.chart)), indent=2))


if __name__ == "__main__":
    main()
