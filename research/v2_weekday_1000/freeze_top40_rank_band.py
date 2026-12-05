"""Freeze the selected Open rank-band rule with outcomes preceding the trial."""

import argparse
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from top40_probability_budget import forecast
from top40_rank_band import band_ids


def freeze(rows: list[dict], start: date, rule: dict) -> dict:
    oldest = (start - timedelta(days=rule["span"])).isoformat()
    earlier = [row for row in rows if oldest <= row["date"] < start.isoformat()]
    assert earlier
    earlier.sort(key=lambda row: (row["date"], row["market"]))
    actual = np.array([row["actual"][0] for row in earlier])
    base = np.array([row["open"]["experts"]["sp30"] for row in earlier])
    probability = np.array([row["open"]["probabilities"] for row in earlier])
    band = band_ids(probability, base, rule["width"])
    # Fixed size includes bands whose events were absent in this window.
    size = 6 * ((probability.shape[1] + rule["width"] - 1) // rule["width"])
    counts = np.bincount(band.ravel(), minlength=size)
    hits = np.bincount(band[np.arange(len(earlier)), actual], minlength=size)
    rates = (hits + 2) / (counts + 440)
    sample_scores = (1 - rule["strength"]) * np.log(probability[-3:]) + rule["strength"] * np.log(rates[band[-3:]])
    picks = forecast(sample_scores, base[-3:], rule["keep"])
    fixtures = [{"probabilities": p.tolist(), "base": b.tolist(), "expected": chosen.tolist()}
                for p, b, chosen in zip(probability[-3:], base[-3:], picks, strict=True)]
    return {"startsOn": start.isoformat(), "trainingThrough": earlier[-1]["date"], "draws": len(earlier),
            "width": rule["width"], "strength": rule["strength"], "keep": rule["keep"], "rates": rates.tolist(),
            "fixtures": fixtures}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("rule", type=Path)
    parser.add_argument("start", type=date.fromisoformat)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    rule = json.loads(args.rule.read_text(encoding="utf-8"))["open"]["selected"]
    rows = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as stream:
            next(stream)
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert len(rows) == len({(row["date"], row["market"]) for row in rows})
    args.output.write_text(json.dumps(freeze(rows, args.start, rule), separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
