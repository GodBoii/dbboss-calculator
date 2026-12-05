"""Correct recurring exact-panel probability errors using earlier forecasts."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import PANELS
from top40_probability_budget import forecast
from top40_transition import PERIODS


def past_residuals(days, markets, actual, probabilities, window, local):
    residual = np.empty_like(probabilities)
    for day in np.unique(days):
        past = (days < day) & (days >= day - window)
        observed = np.bincount(actual[past], minlength=len(PANELS))
        expected = probabilities[past].sum(axis=0)
        pooled = (observed + 2) / (expected + 2)
        today = days == day
        if not local:
            residual[today] = np.log(pooled)
            continue
        for market in np.unique(markets[today]):
            same = markets == market
            prior = past & same
            count = np.bincount(actual[prior], minlength=len(PANELS))
            mass = probabilities[prior].sum(axis=0)
            residual[today & same] = np.log((count + 4 * pooled) / (mass + 4))
    return residual


def evaluate(rows, channel):
    dates = np.array([row["date"] for row in rows])
    days = dates.astype("datetime64[D]").astype(int)
    markets = np.array([row["market"] for row in rows])
    actual = np.array([row["actual"][channel == "known"] for row in rows])
    probabilities = np.array([row[channel]["probabilities"] for row in rows])
    base = np.array([row[channel]["experts"]["sp30"] for row in rows])
    current = (base == actual[:, None]).any(axis=1)
    legacy = np.array([row[channel]["hits"]["merged60"] for row in rows], dtype=bool)
    np.testing.assert_allclose(probabilities.sum(axis=1), 1)
    variants = []
    for window in (60, 120, 240):
        for local in (False, True):
            residual = past_residuals(days, markets, actual, probabilities, window, local)
            for weight in (0.25, 0.75):
                adjusted = np.log(probabilities) + weight * residual
                for protect in (0, 24, 32):
                    hit = (forecast(adjusted, base, protect) == actual[:, None]).any(axis=1)
                    blocks = {}
                    for name, (start, end) in PERIODS.items():
                        mask = (dates >= start) & (dates < end)
                        blocks[name] = {"draws": int(mask.sum()), "hits": int(hit[mask].sum()),
                                        "current40": int(current[mask].sum()), "old60": int(legacy[mask].sum()),
                                        "wins": int((hit[mask] & ~legacy[mask]).sum()),
                                        "losses": int((~hit[mask] & legacy[mask]).sum())}
                    variants.append(dict(window=window, local=local, weight=weight, protect=protect, periods=blocks))
    def gain(candidate, name):
        block = candidate["periods"][name]
        return block["hits"] - block["current40"]
    viable = (c for c in variants if gain(c, "development") >= 0 and gain(c, "selection") > 0)
    return {"selected": max(viable, key=lambda c: (gain(c, "selection"), gain(c, "development")), default=None),
            "variants": variants}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("shards", nargs="+", type=Path)
    args = parser.parse_args()
    rows = []
    for path in args.shards:
        with path.open(encoding="utf-8-sig") as file:
            next(file)
            rows.extend(json.loads(line) for line in file if line.strip())
    assert len(rows) == len({(row["market"], row["date"]) for row in rows})
    report = {name: evaluate(rows, name) for name in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
