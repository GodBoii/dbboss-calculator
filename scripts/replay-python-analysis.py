"""Replay the standalone Python AdvancedPredictor on the same dated charts as V2."""

from __future__ import annotations

import argparse
import calendar
from datetime import date, datetime
import gzip
import hashlib
import json
from pathlib import Path
import sys
from typing import TypedDict
from unittest.mock import patch

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scraper"))
import advanced_predictor as engine


class Draw(TypedDict):
    market: str
    date: date
    open: str
    close: str


class ReplayPredictor(engine.AdvancedPredictor):
    def load_latest_data(self) -> pd.DataFrame:
        return pd.DataFrame()


def cutoff(day: date) -> date:
    year, month = divmod(day.year * 12 + day.month - 1 - 28, 12)
    month += 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def replay(draws: list[Draw], start: date, end: date) -> list[dict[str, object]]:
    predictor = ReplayPredictor()
    result: list[dict[str, object]] = []
    for day in sorted({row["date"] for row in draws if start <= row["date"] <= end}):
        prior = [row for row in draws if cutoff(day) <= row["date"] < day]
        for actual in (row for row in draws if row["date"] == day and row["open"] and row["close"]):
            eligible = {name for name in predictor.high_volume}
            eligible.add(actual["market"])
            observations = [(entry["market"], panel) for entry in prior if entry["market"] in eligible
                            for panel in (entry["open"], entry["close"]) if panel]
            predictor.df = pd.DataFrame(observations, columns=["market", "panel"])
            with patch.object(engine, "datetime", wraps=datetime) as clock:
                clock.now.return_value = datetime(day.year, day.month, day.day, 9)
                forecast = predictor.analyze_market(actual["market"])
            if forecast is None:
                raise ValueError(f"No Python forecast for {actual['market']} on {day}")
            ranking = forecast["top_picks"]
            top10 = {item["panel"] for item in ranking[:10]}
            top6 = list(dict.fromkeys(item["sutta"] for item in ranking))[:6]
            open6 = str(predictor.calculate_sutta(actual["open"])) in top6
            close6 = str(predictor.calculate_sutta(actual["close"])) in top6
            result.append({"market": actual["market"], "date": day.isoformat(),
                           "open": actual["open"], "close": actual["close"],
                           "score": {"open10": actual["open"] in top10, "close10": actual["close"] in top10,
                                     "open6": open6, "close6": close6, "jodi36": open6 and close6}})
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    contents = args.source.read_bytes()
    if args.source.suffix == ".gz":
        contents = gzip.decompress(contents)
    snapshot = json.loads(contents)
    draws: list[Draw] = []
    for market, rows in snapshot["markets"].items():
        for row in rows:
            label, iso = row["id"].split("|", 1)
            if label != market:
                raise ValueError(f"Unexpected chart market {label}, expected {market}")
            draws.append({"market": market, "date": date.fromisoformat(iso),
                          "open": row["openPanel"], "close": row["closePanel"]})
    draws.sort(key=lambda row: (row["date"], row["market"]))
    events = replay(draws, date.fromisoformat(snapshot["start"]), date.fromisoformat(snapshot["end"]))
    args.output.write_text(json.dumps({"model": "scraper/advanced_predictor.py",
                                       "sourceSha256": hashlib.sha256(contents).hexdigest(),
                                       "events": events}), encoding="utf-8")
    print(f"Python AdvancedPredictor: evaluated {len(events)} held-out draws")


if __name__ == "__main__":
    main()
