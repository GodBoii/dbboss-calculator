"""Fit Sutta rankings using pair comparisons near the five-pick cutoff."""

import argparse
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit


HERE = Path(__file__).resolve().parent
FINALISTS = runpy.run_path(str(HERE / "verify-sutta-top5-finalists-2025.py"))
CONTEXT = runpy.run_path(str(HERE / "study-sutta-top5-context.py"))
STUDY = CONTEXT["STUDY"]


def training_pairs(features: np.ndarray, labels: np.ndarray, order: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    rows = np.arange(len(labels))
    known = (order[:, :5] == labels[:, None]).any(axis=1)
    rivals = np.where(known[:, None], order[:, 5:8], order[:, 2:5])
    difference = features[rows, labels][:, None, :] - features[rows[:, None], rivals]
    return difference, known


def objective(weights: np.ndarray, pairs: np.ndarray, anchors: np.ndarray) -> tuple[float, np.ndarray]:
    margin = np.einsum("ndf,f->nd", pairs, weights) + anchors
    strength = 0.10
    penalty = 0.5 * strength * float(weights @ weights)
    gradient = -np.einsum("nd,ndf->f", expit(-margin), pairs) / margin.size + strength * weights
    return float(np.logaddexp(0, -margin).mean() + penalty), gradient


def forecasts(rows: list[dict], features: np.ndarray, labels: np.ndarray, order: np.ndarray) -> np.ndarray:
    weeks = np.array([(date.fromisoformat(row["date"]).toordinal() - 1) // 7 for row in rows])
    pairs, _ = training_pairs(features, labels, order)
    anchor = 0.2 * features[:, :, 0]
    scores = anchor.copy()
    weights = np.zeros(features.shape[2])
    for week in np.unique(weeks):
        train = weeks < week
        if train.sum() < 240:
            continue
        fit = minimize(objective, weights, args=(pairs[train], 0.2 * pairs[train, :, 0]),
                       jac=True, method="L-BFGS-B", options={"maxiter": 150})
        if not fit.success:
            raise RuntimeError(f"Cutoff fit failed in week {week}: {fit.message}")
        weights = fit.x
        selected = weeks == week
        scores[selected] += np.einsum("ndf,f->nd", features[selected], weights)
    return scores


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market-date.")
    pooled = np.concatenate(list(charts.values()))
    transitions = STUDY["pooled_transitions"](charts)
    report = {}
    for channel, (name, _, baseline, finalist, labels) in enumerate(FINALISTS["finalist_picks"](rows, charts)):
        order = np.array([[digit for digit, _ in row["v2"][channel]] for row in rows])
        features = np.stack([CONTEXT["choice_features"](row, channel, charts, pooled, transitions) for row in rows])
        indicators = np.zeros((len(rows), 10))
        indicators[np.arange(len(rows))[:, None], finalist] = 1
        features = np.concatenate((features, indicators[:, :, None] - 0.5), axis=2)
        estimates = forecasts(rows, features, labels, order)
        picks = np.array([STUDY["top_five"](score, STUDY["ranked_scores"](row["v2"][channel]))
                          for row, score in zip(rows, estimates)])
        periods = {"full": ("2025-01-01", "2026-12-01"),
                   "2025": ("2025-01-01", "2025-12-31"), **FINALISTS["OPEN"]["PERIODS"]}
        report[name] = {}
        for period, (start, end) in periods.items():
            mask = np.array([start <= row["date"] <= end for row in rows])
            selected = [row for row, use in zip(rows, mask) if use]
            if not selected:
                continue
            summarize = FINALISTS["UPDATE"]["EARLIER"]["summarize"]
            report[name][period] = {
                "cutoff_fit_vs_v2": summarize(selected, baseline[mask], picks[mask], labels[mask]),
                "finalist_vs_v2": summarize(selected, baseline[mask], finalist[mask], labels[mask]),
            }
    return report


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
