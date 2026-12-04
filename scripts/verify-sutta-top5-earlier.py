"""Verify fixed Sutta challengers on all chart events in January–March 2026."""

import argparse
import csv
import gzip
import json
import runpy
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
MARKET = runpy.run_path(str(HERE / "study-sutta-top5-market-robustness.py"))
LAGS = runpy.run_path(str(HERE / "study-sutta-top5-draw-lags.py"))
STUDY = LAGS["STUDY"]
START, END = "2026-01-01", "2026-03-31"


def summarize(rows: list[dict], before: np.ndarray, candidate: np.ndarray, labels: np.ndarray) -> dict:
    v2_hits = (before == labels[:, None]).any(axis=1)
    hits = (candidate == labels[:, None]).any(axis=1)
    weekly = defaultdict(lambda: (0, 0))
    for row, old, new in zip(rows, v2_hits, hits):
        week = (date.fromisoformat(row["date"]).toordinal() - 1) // 7
        gain, draws = weekly[week]
        weekly[week] = gain + int(new) - int(old), draws + 1
    return {"n": len(rows), "v2_hits": int(v2_hits.sum()), "hits": int(hits.sum()),
            "wins": int((hits & ~v2_hits).sum()), "losses": int((v2_hits & ~hits).sum()),
            "paired_week_interval_pp": STUDY["interval"](weekly)}


def verify(chart_file: Path, replay_files: list[Path]) -> dict:
    charts = defaultdict(list)
    expected = set()
    with gzip.open(chart_file, "rt", encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source):
            iso, market = row["date"], row["market"]
            charts[market].append([iso, row["open"], row["close"]])
            if START <= iso <= END:
                expected.add((market, iso))
    for history in charts.values():
        history.sort()
    rows = []
    for file in replay_files:
        with file.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    rows.sort(key=lambda row: (row["date"], row["market"]))
    actual_keys = {(row["market"], row["date"]) for row in rows}
    if len(actual_keys) != len(rows) or actual_keys != expected:
        raise ValueError(f"Replay coverage is incomplete or duplicated: {len(expected - actual_keys)} missing, "
                         f"{len(actual_keys - expected)} unexpected, {len(rows) - len(actual_keys)} duplicated.")
    frozen = MARKET["frozen_candidates"](rows, charts)
    digit_charts = STUDY["read_charts"](chart_file)
    estimates = [LAGS["offset_ranks"](digit_charts, rows, side) for side in (1, 2)]
    lag_mix = np.average(list(estimates[0].values()), axis=0, weights=LAGS["MIXTURE_WEIGHTS"])
    results = {}
    for channel, name in enumerate(MARKET["CHANNELS"]):
        ranks = [row["v2"][channel] for row in rows]
        before = np.array([[digit for digit, _ in ranking[:5]] for ranking in ranks])
        labels = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        results[name] = {"frozen": summarize(rows, before, frozen[:, channel], labels)}
        if channel < 2:
            offsets = lag_mix if channel == 0 else estimates[1][7]
            picks = np.array([STUDY["top_five"](scores, STUDY["ranked_scores"](ranking))
                              for scores, ranking in zip(offsets, ranks)])
            method = "lag_mixture" if channel == 0 else "lag_7"
            results[name][method] = summarize(rows, before, picks, labels)
    return {"start": START, "end": END, "markets": sorted({market for market, _ in actual_keys}),
            "scores": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    print(json.dumps(verify(args.chart, args.replays), indent=2))


if __name__ == "__main__":
    main()
