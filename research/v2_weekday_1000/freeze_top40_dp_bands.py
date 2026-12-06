"""Freeze the post-Open DP rank-band challenger for the next forward cohort."""

import argparse
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from top40_rank_band import band_ids
from top40_specialists import select_tail


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("rule", type=Path)
    parser.add_argument("start", type=date.fromisoformat)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    rule = json.loads(args.rule.read_text(encoding="utf-8"))["known"]["dp"]["selected"]
    oldest = (args.start - timedelta(days=rule["span"])).isoformat()
    rows = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as source:
            next(source)
            rows.extend(row for line in source if line.strip() and oldest <= (row := json.loads(line))["date"] < args.start.isoformat())
    assert rows and len(rows) == len({(row["date"], row["market"]) for row in rows})
    rows.sort(key=lambda row: (row["date"], row["market"]))
    base = np.array([row["known"]["specialistCopies"]["dp"] for row in rows])
    top = np.array([row["known"]["experts"]["sp30"][:10] for row in rows])
    probability = np.array([row["known"]["probabilities"] for row in rows])
    actual = np.array([row["actual"][1] for row in rows])
    bands = band_ids(probability, base, rule["width"])
    size = 6 * ((probability.shape[1] + rule["width"] - 1) // rule["width"])
    exposures = np.bincount(bands.ravel(), minlength=size)
    observed = np.bincount(bands[np.arange(len(rows)), actual], minlength=size)
    rates = (observed + 2) / (exposures + 440)
    bonus = np.zeros(probability[-3:].shape)
    bonus[np.arange(len(bonus))[:, None], base[-3:]] = 0.5 * np.linspace(1, 0.2, 20)
    strength = rule["weight"]
    scores = (1 - strength) * np.log(probability[-3:]) + strength * np.log(rates[bands[-3:]]) + bonus
    expected = select_tail(scores, base[-3:], top[-3:], 2, rule["keep"])
    data = {"startsOn": args.start.isoformat(), "trainingThrough": rows[-1]["date"], "draws": len(rows),
            "width": rule["width"], "strength": strength, "keep": rule["keep"], "rates": rates.tolist(),
            "fixtures": [dict(probabilities=p.tolist(), base=b.tolist(), top=t.tolist(), expected=e.tolist())
                         for p, b, t, e in zip(probability[-3:], base[-3:], top[-3:], expected, strict=True)]}
    args.output.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
