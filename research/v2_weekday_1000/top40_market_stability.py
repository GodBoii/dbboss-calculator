"""Measure concentration of held-out gains for the selected forward recipes."""

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np

from study import KIND
from top40_digit_guidance import ABSENT, corrections
from top40_probability_budget import forecast
from top40_rank_band import band_ids, causal_rates
from top40_specialists import select_tail
from top40_transition import PERIODS


def audit_rows(dates, markets, eligible, prediction, control, legacy=None):
    result = {}
    for name, (start, end) in PERIODS.items():
        if name not in ("audit", "extension"):
            continue
        block = eligible & (dates >= start) & (dates < end)
        subgroups = {}
        for market in sorted(set(markets[block])):
            subset = block & (markets == market)
            subgroups[market] = {"draws": int(subset.sum()), "hits": int((subset & prediction).sum()),
                                "base": int((subset & control).sum())}
            if legacy is not None:
                subgroups[market]["old60"] = int((subset & legacy).sum())
        delta = {market: metrics["hits"] - metrics["base"] for market, metrics in subgroups.items()}
        total = sum(delta.values())
        directions = Counter("gain" if value > 0 else "loss" if value < 0 else "tie" for value in delta.values())
        result[name] = {"draws": int(block.sum()), "gain": total, "marketDirections": dict(directions),
                        "leaveOneMarketOutGain": [min(total - value for value in delta.values()),
                                                  max(total - value for value in delta.values())] if delta else None,
                        "markets": subgroups}
    return result


def evaluate(rows: list[dict], phase: str, digit_rule: dict, rank_rule: dict) -> dict:
    dates = np.array([row["date"] for row in rows])
    days = dates.astype("datetime64[D]").astype(int)
    markets = np.array([row["market"] for row in rows])
    actual = np.array([row["actual"][phase == "known"] for row in rows])
    indices = np.arange(len(rows))
    source = [row[phase] for row in rows]
    p = np.array([row["probabilities"] for row in source])
    base = np.array([row["experts"]["production40"] for row in source])
    legacy = np.array([row["hits"]["merged60"] for row in source], dtype=bool)
    main = np.array([row["experts"]["sp30"][:10] for row in source])
    actual_mask = np.ones(len(rows), dtype=bool)

    def hits(picks):
        return (picks == actual[:, None]).any(axis=1)

    mass = p @ ABSENT
    shift = corrections(days, markets, mass, ABSENT[actual], digit_rule["span"], digit_rule["local"])
    pair = (mass + digit_rule["shrink"] * shift).argmax(axis=1)
    digit_score = np.log(p) + digit_rule["absent_weight"] * ABSENT[:, pair].T
    result = {"digit_top40": audit_rows(dates, markets, actual_mask, hits(forecast(digit_score, base, 32)), hits(base), legacy)}
    if phase == "open":
        sp = np.array([row["specialistCopies"]["sp"] for row in source])
        result["digit_sp30"] = audit_rows(dates, markets, KIND[actual] == 3,
                                         hits(select_tail(digit_score, sp, main, 3, 26)), hits(sp))
        target_base = base
    else:
        target_base = np.array([row["specialistCopies"]["dp"] for row in source])

    groups = band_ids(p, target_base, rank_rule["width"])
    bins = int(groups.max()) + 1
    counts = np.stack([np.bincount(row, minlength=bins) for row in groups])
    observed = np.eye(bins, dtype=int)[groups[indices, actual]]
    rates = causal_rates(days, counts, observed, rank_rule["span"])[indices[:, None], groups]
    if phase == "open":
        weight = rank_rule["strength"]
        score = (1 - weight) * np.log(p) + weight * np.log(rates)
        result["rank_top40"] = audit_rows(dates, markets, actual_mask, hits(forecast(score, base, rank_rule["keep"])), hits(base), legacy)
    else:
        weight = rank_rule["weight"]
        bonus = np.zeros(p.shape)
        bonus[indices[:, None], target_base] = 0.5 * np.linspace(1, 0.2, 20)
        score = (1 - weight) * np.log(p) + weight * np.log(rates) + bonus
        result["rank_dp20"] = audit_rows(dates, markets, KIND[actual] == 2,
                                        hits(select_tail(score, target_base, main, 2, rank_rule["keep"])), hits(target_base))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("reports", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as stream:
            next(stream)
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert len(rows) == len({(row["market"], row["date"]) for row in rows})

    def load(name):
        return json.loads((args.reports / name).read_text(encoding="utf-8"))

    digit = load("panel-top40-digit-guidance-results.json")
    open_rank = load("panel-top40-rank-band-results.json")["open"]["selected"]
    known_rank = load("panel-specialist-rank-band-results.json")["known"]["dp"]["selected"]
    result = {phase: evaluate(rows, phase, digit[phase]["selected"]["top40"], rank)
              for phase, rank in (("open", open_rank), ("known", known_rank))}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
