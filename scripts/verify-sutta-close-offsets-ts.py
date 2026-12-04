"""Compare the TypeScript prototype with the Python Close blend on real charts."""

import argparse
import json
import runpy
import subprocess
from datetime import date
from pathlib import Path


HERE = Path(__file__).parent
MODEL = runpy.run_path(str(HERE / "study-sutta-top5-pool-parity.py"))
STUDY = MODEL["STUDY"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    charts = STUDY["read_charts"](args.chart)
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as stream:
            rows.extend(json.loads(line) for line in stream if line.strip())
    if not rows or len({(row["market"], row["date"]) for row in rows}) != len(rows):
        raise ValueError("Expected one forecast per market and date.")
    markets = json.loads(subprocess.check_output(["node", "-e",
        "require('./research/dp_panel_v3/ts-loader.cjs'); "
        "console.log(JSON.stringify(require('./src/lib/analysis-markets.ts').POOLED_ANALYSIS_MARKETS))"],
        text=True))
    candidate = MODEL["offset_picks"](rows, charts, {market: charts[market] for market in markets})
    fixture = {
        "charts": {market: [{"date": date.fromordinal(day).isoformat(), "open": int(opened), "close": int(closed)}
                             for day, opened, closed in history] for market, history in charts.items()},
        "forecasts": [{"market": row["market"], "target": row["date"],
                       "baseline": [digit for digit, _ in row["v2"][1]], "expected": picks.tolist()}
                      for row, picks in zip(rows, candidate)],
    }
    subprocess.run(["node", str(HERE / "verify-sutta-close-offsets-ts.cjs")],
                   input=json.dumps(fixture), text=True, check=True)


if __name__ == "__main__":
    main()
