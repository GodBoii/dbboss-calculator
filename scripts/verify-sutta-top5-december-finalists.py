"""Score each live recipe using the frozen December 2–4 app chart capture."""

import argparse
import gzip
import hashlib
import json
import runpy
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
OPEN = runpy.run_path(str(HERE / "forward-sutta-open-blend.py"))
CLOSE = runpy.run_path(str(HERE / "forward-sutta-close-update.py"))
PRE = OPEN["FORWARD"]
SUMMARIZE = CLOSE["UPDATE"]["EARLIER"]["summarize"]
START, END = "2026-12-02", "2026-12-04"


def compare(snapshot: dict, rows: list[dict]) -> dict:
    charts = snapshot["charts"]
    target = {(market, day): (opened, closed) for market, history in charts.items()
              for day, opened, closed in history if START <= day <= END and opened and closed}
    outcomes = {(row["market"], row["date"]): tuple(row["actual"]) for row in rows}
    expected = {key: tuple(PRE["sutta"](panel) for panel in panels) for key, panels in target.items()}
    if outcomes != expected or len(outcomes) != len(rows):
        raise ValueError("The replay must exactly match the completed chart events.")
    rows = sorted(rows, key=lambda row: (row["date"], row["market"]))
    channels = {
        "open": (0, OPEN["forecasts"]),
        "close_pre": (1, PRE["blended_close_forecasts"]),
        "close_known": (2, CLOSE["forecasts"]),
    }
    scores = {}
    for channel, (index, predict) in channels.items():
        entries = [{"market": row["market"], "date": row["date"], "cutoff": None,
                    "rankings": {channel: [digit for digit, _ in row["v2"][index]]},
                    "nativeOpen": [digit for digit, _ in row["native"][0]],
                    "openPanel": target[row["market"], row["date"]][0] if index == 2 else None}
                   for row in rows]
        picks = predict({"charts": charts, "forecasts": entries})
        if [(row["market"], row["date"]) for row in rows] != [(row["market"], row["date"]) for row in picks]:
            raise ValueError(f"Forecast order changed for {channel}.")
        v2 = np.array([pick["baseline"] for pick in picks])
        candidate = np.array([pick["candidate"] for pick in picks])
        actual = np.array([row["actual"][0 if index == 0 else 1] for row in rows])
        scores[channel] = SUMMARIZE(rows, v2, candidate, actual)
    return {"window": [START, END], "captured_at": snapshot["capturedAt"],
            "markets": sorted({row["market"] for row in rows}), "scores": scores}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("replay", type=Path)
    args = parser.parse_args()
    with gzip.open(args.snapshot, "rt", encoding="utf-8") as stream:
        charts = json.load(stream)
    with args.replay.open(encoding="utf-8-sig") as stream:
        rows = [json.loads(line) for line in stream if line.strip()]
    report = compare(charts, rows)
    report["snapshot_sha256"] = hashlib.sha256(args.snapshot.read_bytes()).hexdigest()
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
