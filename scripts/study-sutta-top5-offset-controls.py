"""Separate offset effects from marginal digit frequencies on prior draws."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
POOL = runpy.run_path(str(HERE / "study-sutta-top5-pool-parity.py"))
EFFECT = runpy.run_path(str(HERE / "study-sutta-top5-cross-market.py"))["offset_effect"]
STUDY = POOL["STUDY"]
SUMMARIZE = POOL["BLEND"]["EARLIER"]["summarize"]


def pairs(chart: np.ndarray, lag: int, side: int) -> np.ndarray:
    return np.column_stack((chart[lag:, 0], chart[lag:, side], chart[:-lag, side], chart[:-lag, 3 - side]))


def residuals(rows: list[dict], charts: dict, side: int) -> tuple[np.ndarray, np.ndarray]:
    pooled = {lag: np.concatenate([pairs(chart, lag, side) for chart in charts.values()]) for lag in (1, 7)}
    frequency, effects = [], []
    for row in rows:
        day = date.fromisoformat(row["date"]).toordinal()
        local = charts[row["market"]]
        local = local[(local[:, 0] < day) & (local[:, 0] >= day - 730)]
        frequency.append(STUDY["frequency"](local[:, side]))
        forecast = np.zeros(10)
        for lag in (1, 7):
            pool = pooled[lag]
            past = pool[(pool[:, 0] < day) & (pool[:, 0] >= day - 730)]
            for column, reference, weight in ((2, side, .75), (3, 3 - side, .25)):
                effect = EFFECT(past[:, column], past[:, 1])
                forecast += weight * np.roll(effect, local[-lag, reference]) / 2
        effects.append(forecast)
    return np.stack(frequency), np.stack(effects)


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(r["date"], r["market"]) for r in rows}) != len(rows):
        raise ValueError("Expected a nonempty replay with unique market-date keys.")
    priors = {side: residuals(rows, charts, side) for side in (1, 2)}
    periods = {"combined": ("2025-07-01", "2026-12-01"), "2025_half": ("2025-07-01", "2025-12-31"),
               **POOL["OPEN"]["PERIODS"]}
    report = {}
    for channel, name in enumerate(("open", "close_pre", "close_known")):
        side = 1 if channel == 0 else 2
        frequency, effects = priors[side]
        rankings = [row["v2"][channel] for row in rows]
        base = np.stack([STUDY["ranked_scores"](ranking) for ranking in rankings])
        original = np.array([[digit for digit, _ in rank[:5]] for rank in rankings])
        label = np.array([row["actual"][side - 1] for row in rows])
        variants = {
            "frequency": frequency,
            "offset_residual_only": effects,
            "frequency_with_residual": frequency + effects,
            "v2_with_residual": base + 2 * effects,
        }
        picks = {candidate: np.array([STUDY["top_five"](score, tie) for score, tie in zip(values, base)])
                 for candidate, values in variants.items()}
        report[name] = {}
        for period, (start, end) in periods.items():
            eligible = np.array([start <= row["date"] <= end for row in rows])
            selected = [row for row, include in zip(rows, eligible) if include]
            if selected:
                report[name][period] = {
                    model: SUMMARIZE(selected, original[eligible], forecast[eligible], label[eligible])
                    for model, forecast in picks.items()}
    return report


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
