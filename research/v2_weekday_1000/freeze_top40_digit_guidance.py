"""Freeze one Open and one post-Open absence-guided rule for forward testing."""

import argparse
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from top40_digit_guidance import ABSENT, corrections
from top40_probability_budget import forecast
from top40_specialists import select_tail


def freeze(events: list[dict], phase: str, start: date, recipe: dict) -> dict:
    oldest = (start - timedelta(days=recipe["span"])).isoformat()
    rows = sorted((row for row in events if oldest <= row["date"] < start.isoformat()),
                  key=lambda row: (row["date"], row["market"]))
    assert len(rows) >= 100
    target_day = np.datetime64(start.isoformat(), "D").astype(int)
    dates = np.array([row["date"] for row in rows]).astype("datetime64[D]").astype(int)
    p = np.array([row[phase]["probabilities"] for row in rows])
    actual = np.array([row["actual"][phase == "known"] for row in rows])
    markets = [row["market"] for row in rows]
    targets = sorted(set(markets)) + ["__pooled__"]
    example = np.zeros((len(targets), ABSENT.shape[1]))
    shifts = corrections(np.r_[dates, [target_day] * len(targets)], np.array(markets + targets),
                         np.concatenate((p @ ABSENT, example)), np.concatenate((ABSENT[actual], example)),
                         recipe["span"], recipe["local"])[-len(targets):] * recipe["shrink"]
    offsets = dict(zip(targets, shifts.tolist(), strict=True))
    fixtures = []
    for row in rows[-3:]:
        raw = row[phase]
        base = np.array(raw["experts"]["production40"])[None, :]
        probability = np.array(raw["probabilities"])
        pair = int(np.argmax(probability @ ABSENT + offsets[row["market"]]))
        strength = recipe["absent_weight"]
        scores = (np.log(probability) + strength * ABSENT[:, pair])[None, :]
        sp = np.array(raw["specialistCopies"]["sp"])[None, :]
        top = np.array(raw["experts"]["sp30"][:10])[None, :]
        fixtures.append(dict(market=row["market"], probability=probability.tolist(), base=base[0].tolist(),
                             top=top[0].tolist(), sp=sp[0].tolist(), pair=pair,
                             expected40=forecast(scores, base, 32)[0].tolist(),
                             expectedSp=select_tail(scores, sp, top, 3, 26)[0].tolist() if phase == "open" else None))
    return {"trainingThrough": rows[-1]["date"], "draws": len(rows), "weight": recipe["absent_weight"],
            "offsets": offsets, "fixtures": fixtures}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("recipes", type=Path)
    parser.add_argument("start", type=date.fromisoformat)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    recipes = json.loads(args.recipes.read_text(encoding="utf-8"))
    events = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as stream:
            next(stream)
            events.extend(json.loads(line) for line in stream if line.strip())
    assert len(events) == len({(row["market"], row["date"]) for row in events})
    result = {"startsOn": args.start.isoformat(), **{
        phase: freeze(events, phase, args.start, recipes[phase]["selected"]["top40"]) for phase in ("open", "known")}}
    args.output.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
