"""Measure frozen Sutta forecasts by market and test a causal local selector."""

import argparse
import csv
import gzip
import json
import runpy
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
FORWARD = runpy.run_path(str(Path(__file__).with_name("forward-sutta-top5.py")))
CHANNELS = CONTEXT["CHANNELS"]


def frozen_candidates(rows: list[dict], charts: dict) -> np.ndarray:
    """Use the same frozen rankings that the prospective registry records."""
    panels = {(market, day): (opened, closed)
              for market, history in charts.items() for day, opened, closed in history}
    entries = []
    for row in rows:
        key = row["market"], row["date"]
        opened, closed = panels[key]
        if [FORWARD["sutta"](opened), FORWARD["sutta"](closed)] != row["actual"]:
            raise ValueError(f"Replay outcome does not match chart for {key}.")
        entries.append({
            "date": row["date"], "market": row["market"], "openPanel": opened, "cutoff": None,
            "rankings": {name: [digit for digit, _ in ranking] for name, ranking in zip(CHANNELS, row["v2"])},
        })
    forecasts = FORWARD["registered_forecasts"]({"charts": charts, "forecasts": entries})
    return np.array([entry["candidate"] for entry in forecasts]).reshape(len(rows), 3, 5)


def choose_locally(rows: list[dict], scores: np.ndarray, channel: int,
                   threshold: float, share: float) -> np.ndarray:
    """Adopt a frozen candidate only when past discordant outcomes favor it."""
    weekly = defaultdict(list)
    for index, row in enumerate(rows):
        week = (date.fromisoformat(row["date"]).toordinal() - 1) // 7
        weekly[week].append(index)
    stats = defaultdict(lambda: np.zeros(2))
    pooled = np.zeros(2)
    chosen = np.full((len(rows), 10), -1.0)
    for _, indexes in sorted(weekly.items()):
        completed = []
        for index in indexes:
            row = rows[index]
            market = row["market"]
            before = [digit for digit, _ in row["v2"][channel][:5]]
            proposed = scores[index]
            wins, losses = (1 - share) * stats[market] + share * pooled
            use = wins + losses >= 12 and (wins - losses) > threshold * np.sqrt(wins + losses)
            chosen[index, proposed if use else before] = 1.0
            actual = row["actual"][0 if channel == 0 else 1]
            difference = int(actual in proposed) - int(actual in before)
            completed.append((market, np.array([difference == 1, difference == -1])))
        # All markets in the forecast week use the same earlier-week cutoff.
        for market, result in completed:
            stats[market] += result
            pooled += result
    return chosen


def study(rows: list[dict], charts: dict) -> dict:
    frozen = frozen_candidates(rows, charts)
    markets = np.array([row["market"] for row in rows])
    tables = {}
    for channel, name in enumerate(CHANNELS):
        actual = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        scores = np.full((len(rows), 10), -1.0)
        scores[np.arange(len(rows))[:, None], frozen[:, channel]] = 1.0
        variants = {"frozen": scores, "local_guard": choose_locally(rows, frozen[:, channel], channel, 0.75, 0),
                    "pooled_guard": choose_locally(rows, frozen[:, channel], channel, 0.75, 0.05)}
        tables[name] = {}
        for model, predictions in variants.items():
            per_market = {}
            for market in sorted(set(markets)):
                mask = markets == market
                selected = [row for row in rows if row["market"] == market]
                result = CONTEXT["compare"](selected, actual[mask], predictions[mask], channel)
                per_market[market] = {period: summary for period, summary in result.items() if summary["n"]}
            tables[name][model] = {
                "all": CONTEXT["compare"](rows, actual, predictions, channel),
                "markets": per_market,
            }
    return tables


def early_check(rows: list[dict], charts: dict) -> dict:
    """Report the frozen candidate rules against V2 on older matched draws."""
    picks = frozen_candidates(rows, charts)
    groups = defaultdict(lambda: defaultdict(lambda: [0, 0, 0, 0, 0]))
    for index, row in enumerate(rows):
        for channel, name in enumerate(CHANNELS):
            actual = row["actual"][0 if channel == 0 else 1]
            then = actual in [digit for digit, _ in row["v2"][channel][:5]]
            candidate = actual in picks[index, channel]
            tally = groups[row["market"]][name]
            tally[0] += 1
            tally[1] += int(then)
            tally[2] += int(candidate)
            tally[3] += int(candidate and not then)
            tally[4] += int(then and not candidate)
    return {market: {channel: dict(zip(("n", "v2_hits", "hits", "wins", "losses"), tally))
                     for channel, tally in channels.items()}
            for market, channels in groups.items()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    parser.add_argument("--early-check", action="store_true")
    args = parser.parse_args()
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    if not rows or len({(row["date"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and date.")
    charts = defaultdict(list)
    with gzip.open(args.chart, "rt", encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source):
            charts[row["market"]].append([row["date"], row["open"], row["close"]])
    for history in charts.values():
        history.sort()
    report = early_check(rows, charts) if args.early_check else study(rows, charts)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
