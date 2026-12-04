"""Refit the archived Open marginal recipe and replay its first 40 panels."""

import argparse
import gzip
import json
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np

from learn_joint import START, TRAIN_END, fit, normalize
from study import INDEX, KIND, features, load_history


ROOT = Path(__file__).resolve().parents[2]
CHART = ROOT / "backtest_reports/2026-11-29/weekday-panel-source.csv.gz"
RECENT = ROOT / "backtest_reports/2026-12-02/market-sync-source.json.gz"


def merged_history() -> dict[str, np.ndarray]:
    history = {market: {int(row[0]): tuple(map(int, row)) for row in rows}
               for market, rows in load_history(CHART).items()}
    with gzip.open(RECENT, "rt", encoding="utf-8") as source:
        recent = json.load(source)
    weekdays = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    for market, rows in recent["markets"].items():
        market_rows = history.setdefault(market, {})
        for row in rows:
            if row["openPanel"] not in INDEX or row["closePanel"] not in INDEX:
                continue
            weekday = weekdays.index(row["day"])
            day = datetime.strptime(row["dateRangeStart"], "%d/%m/%Y").date() + timedelta(days=weekday)
            if not recent["start"] <= day.isoformat() <= recent["end"]:
                continue
            ordinal = day.toordinal()
            draw = (ordinal, weekday, INDEX[row["openPanel"]], INDEX[row["closePanel"]])
            if ordinal in market_rows and market_rows[ordinal] != draw:
                raise ValueError(f"Conflicting {market} result on {day}")
            market_rows[ordinal] = draw
    return {market: np.array(sorted(rows.values()), dtype=np.int32) for market, rows in history.items()}


def open_features(history: dict[str, np.ndarray], market: str, ordinal: int, weekday: int) -> np.ndarray:
    # The prior study used 850 days. Only the most recent 450 draws enter the
    # marginal recipe. Preserve that training input and the established pool.
    prior = {name: rows[np.searchsorted(rows[:, 0], ordinal - 850):np.searchsorted(rows[:, 0], ordinal)]
             for name, rows in history.items()}
    peers = [rows for name, rows in prior.items() if name not in (market, "Supreme Day", "Supreme Night")]
    kind = np.stack((KIND == 1, KIND == 2)).astype(float)
    return np.concatenate((kind, normalize(features(prior[market], peers, 2, weekday, None, 450)[:16]))).T


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    arguments = parser.parse_args()
    history = merged_history()
    train = [(market, int(day), int(weekday), int(panel)) for market, rows in history.items()
             for day, weekday, panel, _ in rows if START <= day < TRAIN_END and weekday < 4]
    inputs = np.ascontiguousarray([open_features(history, market, day, weekday)
                                  for market, day, weekday, _ in train])
    weights = fit(inputs, np.array([panel for _, _, _, panel in train]), ridge=3.0)
    forecasts = {}
    for market, rows in history.items():
        for day, weekday, actual, _ in rows:
            iso = date.fromordinal(int(day)).isoformat()
            if not "2026-07-01" <= iso <= "2026-12-01":
                continue
            scores = open_features(history, market, int(day), int(weekday)) @ weights
            picks = np.argsort(-scores, kind="stable")[:40]
            forecasts[f"{iso}/{market}"] = {"actual": int(actual), "panels": picks.tolist()}
    arguments.output.write_text(json.dumps({"trainingRows": len(train), "weights": weights.tolist(),
                                           "forecasts": forecasts}), encoding="utf-8")


if __name__ == "__main__":
    main()
