"""Fit pooled conditional-logit models using pre-replay chart history."""

import json
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import logsumexp

from study import (
    CHANNELS, KIND, SUTTA, coverage_order, features, load_history, load_replay,
    paired_date_interval, rotation_control,
)

RIDGES = (0.03, 0.3, 3.0)
BLENDS = (0.25, 0.5, 1.0)
FAMILIES = ("marginal", "joint", "market_joint")
START = date(2025, 1, 6).toordinal()
TRAIN_END = date(2026, 7, 1).toordinal()


def normalize(matrix: np.ndarray) -> np.ndarray:
    center = matrix - matrix.mean(axis=1, keepdims=True)
    return np.clip(center / np.maximum(matrix.std(axis=1, keepdims=True), 0.01), -4, 4)


def build_inputs(history: dict, labels: list[tuple], channel: str) -> np.ndarray:
    inputs = []
    for market, ordinal, weekday, open_panel, _ in labels:
        past = {name: values[np.searchsorted(values[:, 0], ordinal - 850):np.searchsorted(values[:, 0], ordinal)]
                for name, values in history.items()}
        pool = [values for name, values in past.items() if name not in (market, "Supreme Day")]
        column = 2 if channel == "open" else 3
        current_open = open_panel if channel == "close_known" else None
        short, long = [normalize(features(past[market], pool, column, weekday, current_open, window))
                       for window in (90, 450)]
        kind = np.stack((KIND == 1, KIND == 2)).astype(float)
        same_day = np.zeros((2, 220))
        if current_open is not None:
            same_day[0] = SUTTA == SUTTA[current_open]
            same_day[1, current_open] = 1
        inputs.append(np.concatenate((kind, long, short, same_day)).T)
    return np.ascontiguousarray(inputs, dtype=np.float64)


def fit(inputs: np.ndarray, actual: np.ndarray, ridge: float) -> np.ndarray:
    n, panels, dimensions = inputs.shape
    matrix = inputs.reshape(n * panels, dimensions)
    true_mean = inputs[np.arange(n), actual].mean(axis=0)

    def objective(weights: np.ndarray) -> tuple[float, np.ndarray]:
        logits = (matrix @ weights).reshape(n, panels)
        log_z = logsumexp(logits, axis=1)
        expected = np.exp(logits - log_z[:, None]).ravel() @ matrix / n
        loss = log_z.mean() - true_mean @ weights + ridge * (weights @ weights) / 2
        gradient = expected - true_mean + ridge * weights
        return float(loss), gradient

    result = minimize(objective, np.zeros(dimensions), method="L-BFGS-B", jac=True,
                      options={"maxiter": 100, "ftol": 1e-9})
    if not result.success:
        raise RuntimeError(result.message)
    return result.x


def choose_inputs(inputs: np.ndarray, market_hot: np.ndarray, family: str) -> np.ndarray:
    if family == "marginal":
        return np.ascontiguousarray(inputs[:, :, :18])
    if family == "market_joint":
        # Allow market-specific deviations only for the DP/triple prior and the
        # observed local/pooled panel and digit frequencies.
        columns = inputs[:, :, [0, 1, 2, 3, 10, 11]]
        interactions = columns[:, :, None, :] * market_hot[:, None, :, None]
        return np.concatenate((inputs, interactions.reshape(*inputs.shape[:2], -1)), axis=2)
    return inputs


def fixed60(scores: np.ndarray, actual: np.ndarray) -> np.ndarray:
    best = np.argsort(-scores, axis=1, kind="stable")[:, :60]
    return np.any(best == actual[:, None], axis=1)


def study_channel(history: dict, events: list[dict], channel: str) -> dict:
    train = []
    for market, rows in history.items():
        for iso, weekday, op, cl in rows:
            if START <= iso < TRAIN_END and weekday < 4:
                assert np.searchsorted(rows[:, 0], iso) >= 180
                train.append((market, int(iso), int(weekday), int(op), int(op if channel == "open" else cl)))
    test = []
    for event in events:
        day = date.fromisoformat(event["iso"])
        forecast = event["outputs"][channel]
        test.append((event["market"], day.toordinal(), day.weekday(), event["open"], forecast["actual"]))
    actual = np.array([row[-1] for row in test])
    baseline = np.array([out["actual"] in coverage_order(out)
                         for event in events for out in [event["outputs"][channel]]])
    rank = []
    for event in events:
        out = event["outputs"][channel]
        ranking = list(dict.fromkeys(coverage_order(out) + out["full"]))
        assert len(ranking) == 220
        rank.append(np.argsort(ranking))
    rank_base = np.array(rank)
    assert np.array_equal(rank_base[np.arange(len(test)), actual] < 60, baseline)
    dates = np.array([event["iso"] for event in events])
    dev = dates < "2026-09-01"
    validation = (dates >= "2026-09-01") & (dates < "2026-10-01")
    october = (dates >= "2026-10-01") & (dates < "2026-11-01")
    november = dates >= "2026-11-01"
    periods = (dev, validation, october, november)
    train_x = build_inputs(history, train, channel)
    test_x = build_inputs(history, test, channel)
    market_names = list(history)
    train_hot = np.eye(len(market_names))[[market_names.index(row[0]) for row in train]]
    test_hot = np.eye(len(market_names))[[market_names.index(row[0]) for row in test]]
    train_y = np.array([row[-1] for row in train])
    candidates, outcomes = [], []
    for family in FAMILIES:
        family_train = choose_inputs(train_x, train_hot, family)
        family_test = choose_inputs(test_x, test_hot, family)
        for ridge in RIDGES:
            weights = fit(family_train, train_y, ridge)
            scores = family_test @ weights
            # Standardize each choice set before blending with V2's rank.
            learned = normalize(scores)
            base_score = 1 - 2 * rank_base / 219
            for blend in BLENDS:
                hits = fixed60((1 - blend) * base_score + blend * learned, actual)
                change = [int(hits[mask].sum() - baseline[mask].sum()) for mask in periods]
                candidates.append({"family": family, "ridge": ridge, "blend": blend, "gains": change})
                outcomes.append(hits)
    eligible = [i for i, recipe in enumerate(candidates)
                if recipe["gains"][0] >= 0 and recipe["gains"][1] > 0]
    winner = max(eligible, default=None, key=lambda i: (
        candidates[i]["gains"][1], candidates[i]["gains"][0], -i))
    selected = baseline if winner is None else outcomes[winner]
    delta = selected.astype(int) - baseline.astype(int)
    weeks = sorted({(date.fromisoformat(day) - timedelta(days=date.fromisoformat(day).weekday())).isoformat()
                    for day in dates[october | november]})
    weekly = {}
    for week in weeks:
        end = (date.fromisoformat(week) + timedelta(days=7)).isoformat()
        mask = (dates >= week) & (dates < end)
        weekly[week] = [int(mask.sum()), int(baseline[mask].sum()), int(selected[mask].sum())]
    markets = {}
    for market in history:
        mask = (october | november) & np.array([row[0] == market for row in test])
        markets[market] = [int(mask.sum()), int(baseline[mask].sum()), int(selected[mask].sum())]
    held = october | november
    return {
        "training_rows": len(train), "scored_rows": [int(m.sum()) for m in periods],
        "baseline": [int(baseline[m].sum()) for m in periods],
        "selected_hits": [int(selected[m].sum()) for m in periods],
        "selected": winner, "candidates": candidates, "weekly": weekly, "markets": markets,
        "held_interval_pp": paired_date_interval(delta[held], dates[held]),
        "held_p": rotation_control(delta[held], dates[held]),
    }


def main() -> None:
    directory, source, output = map(Path, sys.argv[1:])
    history = load_history(source)
    events = load_replay(directory)
    results = {}
    for channel in CHANNELS:
        result = study_channel(history, events, channel)
        results[channel] = result
        print(channel, result["baseline"], result["selected_hits"], result["held_interval_pp"],
              result["held_p"], flush=True)
    output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
