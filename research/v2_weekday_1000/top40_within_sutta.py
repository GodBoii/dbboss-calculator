"""Test exact-panel ranking while holding the production Sutta allocation fixed."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from study import KIND, PANELS, SUTTA
from top40_open import merged_history
from top40_transition import OVERLAP, PERIODS, chart_history


def panel_rates(history: dict[str, np.ndarray], market: str, day: int, channel: str, reference: int) -> np.ndarray:
    side = 2 if channel == "open" else 3
    prior = {name: rows[(rows[:, 0] < day) & (rows[:, 0] >= day - 730)] for name, rows in history.items()}
    local = prior[market]
    assert len(local) >= 180
    peers = np.concatenate([rows[:, side] for name, rows in prior.items() if name != market])
    pooled = np.bincount(peers, minlength=len(PANELS)) + 1
    pooled = pooled / pooled.sum()
    overall = np.bincount(local[:, side], minlength=len(PANELS)) + 180 * pooled
    recent = np.bincount(local[-120:, side], minlength=len(PANELS)) + 120 * overall / overall.sum()
    weekday = local[local[:, 1] == date.fromordinal(day).weekday(), side]
    weekly = np.bincount(weekday, minlength=len(PANELS)) + 120 * overall / overall.sum()
    if channel == "open":
        # Predict Open from the preceding draw's Open, with that draw excluded as a label.
        starting, ending = local[:-1, 2], local[1:, 2]
        reference = int(local[-1, 2])
    else:
        starting, ending = local[:, 2], local[:, 3]
    neighbor = ending[(SUTTA[starting] == SUTTA[reference]) | (OVERLAP[reference, starting] >= 2)]
    conditioned = np.bincount(neighbor, minlength=len(PANELS)) + 120 * overall / overall.sum()
    return np.log(np.stack((overall, recent, weekly, conditioned)))


def replace_within_groups(base: np.ndarray, scores: np.ndarray, groups: np.ndarray, protected: int) -> np.ndarray:
    picks = base.copy()
    for row_index, original in enumerate(base):
        score = scores[row_index].copy()
        score[original[:protected]] = -np.inf
        order = np.argsort(-score, kind="stable")
        open_slots = np.arange(protected, len(original))
        for group in np.unique(groups[original[protected:]]):
            slots = open_slots[groups[original[open_slots]] == group]
            eligible = order[(groups[order] == group) & np.isfinite(score[order])]
            assert len(eligible) >= len(slots)
            picks[row_index, slots] = eligible[:len(slots)]
    assert np.all(np.diff(np.sort(picks, axis=1), axis=1) != 0)
    return picks


def evaluate(events: list[dict], history: dict, extension: dict, channel: str) -> dict:
    dates = np.array([row["date"] for row in events])
    actual = np.array([row["actual"][channel == "known"] for row in events])
    base = np.array([row[channel]["experts"]["sp30"] for row in events])
    baseline = (base == actual[:, None]).any(axis=1)
    assert np.array_equal(baseline, [row[channel]["hits"]["sp30"] for row in events])
    anchor = np.full((len(events), len(PANELS)), -np.inf)
    rates = []
    for i, row in enumerate(events):
        experts = row[channel]["experts"]
        order = list(dict.fromkeys(experts["sp30"] + experts["full40"] + experts["proportional40"]
                                   + experts["localBlend"] + experts["recentBlend"]))
        anchor[i, order] = -np.arange(len(order)) / 40
        past = history if row["date"] < "2026-12-02" else extension
        day = date.fromisoformat(row["date"]).toordinal()
        rates.append(panel_rates(past, row["market"], day, channel, row["actual"][0]))
    signals = np.stack(rates)
    variants = []
    for name, groups in (("sutta", SUTTA), ("sutta_kind", SUTTA * 3 + KIND - 1)):
        for protected in (24, 32):
            for strength in (0.25, 0.75):
                for signal, hint in enumerate(("overall", "recent", "weekday", "conditioned")):
                    picks = replace_within_groups(base, anchor + strength * signals[:, signal], groups, protected)
                    assert np.array_equal(groups[base], groups[picks])
                    if channel == "open" and (name, protected, strength, hint) == ("sutta_kind", 32, 0.75, "weekday"):
                        for i, row in enumerate(events):
                            served = row["open"]["experts"].get("weekdaySutta40")
                            if served is not None:
                                np.testing.assert_array_equal(picks[i], served, err_msg=f"{row['market']}/{row['date']}")
                    hits = (picks == actual[:, None]).any(axis=1)
                    variants.append({"group": name, "protected": protected, "feature": hint, "weight": strength, "periods": {
                        key: {"draws": int(mask.sum()), "baseline": int(baseline[mask].sum()), "hits": int(hits[mask].sum()),
                              "wins": int((hits[mask] & ~baseline[mask]).sum()), "losses": int((~hits[mask] & baseline[mask]).sum())}
                        for key, (start, end) in PERIODS.items() if (mask := (dates >= start) & (dates < end)).any()
                    }})

    def gain(item: dict, period: str) -> int:
        count = item["periods"][period]
        return count["wins"] - count["losses"]

    selected = max((item for item in variants if gain(item, "selection") > 0 and gain(item, "development") >= 0),
                   key=lambda item: (gain(item, "selection"), item["protected"]), default=None)
    return {"selected": selected, "variants": variants}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("extension_chart", type=Path)
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    events = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as source:
            next(source)
            events.extend(json.loads(line) for line in source if line.strip())
    assert len(events) == len({(row["market"], row["date"]) for row in events})
    history, extension = merged_history(), chart_history(args.extension_chart)
    results = {channel: evaluate(events, history, extension, channel) for channel in ("open", "known")}
    args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
