"""Compare chronological conditional-logit Sutta rankings against V2."""

import argparse
import json
import runpy
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp


STUDY = runpy.run_path(str(Path(__file__).with_name("evaluate-sutta-top5.py")))
CHANNELS = ("open", "close_pre", "close_known")
VARIANTS = {
    "context_strong_shrinkage": (0.10, 0.0),
    "context_moderate_shrinkage": (0.025, 0.0),
    "context_v2_anchor": (0.10, 0.20),
    "context_weak_v2_anchor": (0.025, 0.10),
}


def choice_features(row: dict, channel: int, charts: dict,
                    pooled: np.ndarray, transitions: np.ndarray, *, include_ranks: bool = True) -> np.ndarray:
    """Return one feature row per digit, with each column centered within the draw."""
    day = date.fromisoformat(row["date"]).toordinal()
    chart = charts[row["market"]]
    local = chart[(chart[:, 0] < day) & (chart[:, 0] >= day - 730)]
    pool = pooled[(pooled[:, 0] < day) & (pooled[:, 0] >= day - 365)]
    trans = transitions[(transitions[:, 0] < day) & (transitions[:, 0] >= day - 730), 1:]
    side = 1 if channel == 0 else 2
    known = row["actual"][0] if channel == 2 else None
    experts = STUDY["experts"](local, pool, trans, day, side, known)
    previous_open, previous_close = local[-1, 1:]
    digit = np.arange(10)
    fields = []
    if include_ranks:
        rank = 15 * (STUDY["ranked_scores"](row["v2"][channel]) - 0.1)
        native = 15 * (STUDY["ranked_scores"](row["native"][side - 1]) - 0.1)
        fields.extend([rank, native, rank * native, (rank > 0).astype(float)])
    fields.extend([(digit == previous_open).astype(float), (digit == previous_close).astype(float),
                   (digit == (previous_open + 5) % 10).astype(float),
                   (digit == (previous_close + 5) % 10).astype(float)])
    frequencies = ("local_frequency", "pooled_frequency", "weekday", "hot30", "transition",
                   "pooled_previous_delta")
    fields.extend(10 * (experts[name] - 0.1) for name in frequencies)
    ages = np.full(10, len(local))
    np.minimum.at(ages, local[:, side], np.arange(len(local) - 1, -1, -1))
    fields.append(np.log1p(ages) / 3)
    fields.append(10 * (STUDY["frequency"](pool[(pool[:, 0] - day) % 7 == 0, side]) - 0.1))
    if known is not None:
        fields.extend([(digit == known).astype(float), (digit == (known + 5) % 10).astype(float),
                       10 * (experts["known_open"] - 0.1), 10 * (experts["pooled_delta"] - 0.1)])
    features = np.column_stack(fields)
    return features - features.mean(axis=0)


def loss(weights: np.ndarray, features: np.ndarray, known: np.ndarray, anchor: np.ndarray,
         penalty: float) -> tuple[float, np.ndarray]:
    scores = np.einsum("ndf,f->nd", features, weights) + anchor
    normalizer = logsumexp(scores, axis=1)
    actual_scores = scores[np.arange(len(known)), known]
    probabilities = np.exp(scores - normalizer[:, None])
    probabilities[np.arange(len(known)), known] -= 1
    objective = (normalizer - actual_scores).mean() + 0.5 * penalty * np.dot(weights, weights)
    gradient = np.einsum("ndf,nd->f", features, probabilities) / len(known) + penalty * weights
    return float(objective), gradient


def predict_epochs(rows: list[dict], features: np.ndarray, labels: np.ndarray,
                   strength: float, anchor_weight: float) -> np.ndarray:
    weeks = np.array([(date.fromisoformat(row["date"]).toordinal() - 1) // 7 for row in rows])
    predictions = np.full((len(rows), 10), np.nan)
    anchor = anchor_weight * features[:, :, 0]
    weights = np.zeros(features.shape[2])
    for week in np.unique(weeks):
        train = weeks < week
        if np.count_nonzero(train) < 240:
            continue
        test = weeks == week
        result = minimize(loss, weights, args=(features[train], labels[train], anchor[train], strength),
                          jac=True, method="L-BFGS-B", options={"maxiter": 150})
        if not result.success:
            raise RuntimeError(f"Conditional logit failed on week {week}: {result.message}")
        weights = result.x
        predictions[test] = np.einsum("ndf,f->nd", features[test], weights) + anchor[test]
    return predictions


def compare(rows: list[dict], labels: np.ndarray, logits: np.ndarray, channel: int) -> dict:
    paired = [(row["date"], int(label in [d for d, _ in row["v2"][channel][:5]]),
               STUDY["hit"](scores, label, STUDY["ranked_scores"](row["v2"][channel])))
              for row, label, scores in zip(rows, labels, logits) if np.isfinite(scores).all()]
    results = {}
    blocks = {
        "primary": ("2026-04-01", "2026-11-26"),
        "development": ("2026-04-01", "2026-08-31"),
        "validation": ("2026-09-01", "2026-10-31"),
        "late": ("2026-11-01", "2026-11-26"),
        "extension": ("2026-11-27", "2026-12-01"),
    }
    for block, (start, end) in blocks.items():
        selected = [(day, v2, context) for day, v2, context in paired if start <= day <= end]
        weekly = defaultdict(lambda: (0, 0))
        for day, v2, context in selected:
            week = (date.fromisoformat(day).toordinal() - 1) // 7
            gain, n = weekly[week]
            weekly[week] = gain + context - v2, n + 1
        results[block] = {
            "n": len(selected), "v2_hits": sum(b for _, b, _ in selected),
            "hits": sum(c for _, _, c in selected),
            "wins": sum(c > b for _, b, c in selected), "losses": sum(c < b for _, b, c in selected),
            "paired_week_interval_pp": STUDY["interval"](weekly),
        }
    return results


def study(rows: list[dict], charts: dict) -> dict:
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and draw date")
    pooled = np.concatenate(list(charts.values()))
    transitions = STUDY["pooled_transitions"](charts)
    scores = {}
    for channel, name in enumerate(CHANNELS):
        features = np.stack([choice_features(row, channel, charts, pooled, transitions) for row in rows])
        side = 0 if channel == 0 else 1
        labels = np.array([row["actual"][side] for row in rows])
        scores[name] = {
            variant: compare(rows, labels, predict_epochs(rows, features, labels, strength, anchor), channel)
            for variant, (strength, anchor) in VARIANTS.items()
        }
    return {"selection": {name: STUDY["select_candidate"](variants) for name, variants in scores.items()},
            "scores": scores}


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
