"""Compare one-digit forecasts and their actual panel-list value on matched draws."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import BITS, INDEX, KIND
from top40_digit_guidance import corrections
from top40_probability_budget import forecast
from top40_specialists import select_tail


def evaluate(events: list[dict], adaptive: list[dict]) -> dict:
    by_key = {(row["date"], row["market"]): row for row in events}
    matched = [(row, by_key[row["date"], row["market"]]) for row in adaptive if (row["date"], row["market"]) in by_key]
    conflicts = [f"{row['date']}/{row['market']}" for row, ledger in matched if INDEX[row["actual"]] != ledger["actual"][0]]
    paired = sorted(((row, ledger) for row, ledger in matched if INDEX[row["actual"]] == ledger["actual"][0]),
                    key=lambda pair: (pair[0]["date"], pair[0]["market"]))
    assert paired
    dates = np.array([row["date"] for row, _ in paired])
    days = np.array([row["date"] for row in events]).astype("datetime64[D]").astype(int)
    all_p = np.array([row["open"]["probabilities"] for row in events])
    markets = np.array([row["market"] for row in events])
    history_target = np.array([row["actual"][0] for row in events])
    keys = {(row["date"], row["market"]): i for i, row in enumerate(events)}
    indices = np.array([keys[row["date"], row["market"]] for row, _ in paired])
    actual = history_target[indices]
    probs = all_p[indices]
    marginals = all_p @ BITS
    archive = np.array([row["probabilities"] for row, _ in paired])
    raw_digit = archive.argmax(axis=1)
    live_digit = np.array([row["adaptive"] for row, _ in paired])
    adaptive_hits = BITS[actual, live_digit].astype(bool)
    baseline = np.array([ledger["open"]["experts"]["production40"] for _, ledger in paired])
    top10 = np.array([ledger["open"]["experts"]["sp30"][:10] for _, ledger in paired])
    sp = np.array([ledger["open"]["specialistCopies"]["sp"] for _, ledger in paired])
    dp = np.array([ledger["open"]["specialistCopies"]["dp"] for _, ledger in paired])
    old60 = np.array([ledger["open"]["hits"]["merged60"] for _, ledger in paired], dtype=bool)
    blocks = {"october": dates < "2026-11-01", "november": dates >= "2026-11-01"}

    def stats(hit: np.ndarray, control: np.ndarray, allowed: np.ndarray) -> dict:
        return {month: {"draws": int(mask.sum()), "hits": int((hit & mask).sum()), "base": int((control & mask).sum()),
                        "wins": int((hit & ~control & mask).sum()), "losses": int((~hit & control & mask).sum())}
                for month, block in blocks.items() if (mask := block & allowed).any()}

    every = np.ones(len(paired), dtype=bool)
    digit_sources = {"adaptive": live_digit, "archive_marginal": raw_digit}
    for span in (60, 120):
        for local in (False, True):
            delta = corrections(days, markets, marginals, BITS[history_target], span, local)[indices]
            digit_sources[f"residual_{span}_{'local' if local else 'pooled'}"] = (archive + delta).argmax(axis=1)
    panel_hits = lambda candidates: (candidates == actual[:, None]).any(axis=1)
    result = {}
    for source, digits in digit_sources.items():
        digit = stats(BITS[actual, digits].astype(bool), adaptive_hits, every)
        panels = {}
        for weight in (0.15, 0.4):
            scores = np.log(probs) + weight * BITS[:, digits].T
            top40 = panel_hits(forecast(scores, baseline, 32))
            points = {"top40": stats(top40, panel_hits(baseline), every), "old60": stats(top40, old60, every),
                      "sp30": stats(panel_hits(select_tail(scores, sp, top10, 3, 26)), panel_hits(sp), KIND[actual] == 3),
                      "dp20": stats(panel_hits(select_tail(scores, dp, top10, 2, 16)), panel_hits(dp), KIND[actual] == 2)}
            panels[str(weight)] = points
        result[source] = {"digit": digit, "panels": panels}
    digit_mass = marginals[indices]
    raw_agrees = digit_mass.argmax(axis=1) == live_digit
    gap = digit_mass.max(axis=1) - digit_mass[np.arange(len(actual)), live_digit]
    confident = digit_mass[np.arange(len(actual)), live_digit] >= 0.30
    gated = {}
    for name, mask in {"agreement": raw_agrees, "disagreement": ~raw_agrees,
                       "within_0025": gap <= 0.025, "confident": confident}.items():
        gated[name] = {}
        for weight in (0.15, 0.4):
            scores = np.log(probs) + weight * BITS[:, live_digit].T
            top40 = np.where(mask[:, None], forecast(scores, baseline, 32), baseline)
            sp30 = np.where(mask[:, None], select_tail(scores, sp, top10, 3, 26), sp)
            dp20 = np.where(mask[:, None], select_tail(scores, dp, top10, 2, 16), dp)
            gated[name][str(weight)] = {"activated": {month: int((month_mask & mask).sum()) for month, month_mask in blocks.items()},
                                        "adaptive_digit": stats(adaptive_hits, BITS[actual, raw_digit].astype(bool), mask),
                                        "top40": stats(panel_hits(top40), panel_hits(baseline), every),
                                        "old60": stats(panel_hits(top40), old60, every),
                                        "sp30": stats(panel_hits(sp30), panel_hits(sp), KIND[actual] == 3),
                                        "dp20": stats(panel_hits(dp20), panel_hits(dp), KIND[actual] == 2)}
    return {"matched": len(paired), "archive": len(adaptive), "outcomeConflicts": conflicts, "results": result, "gated": gated}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("adaptive", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    events = []
    for ledger in args.ledgers:
        with ledger.open(encoding="utf-8-sig") as file:
            next(file)
            events.extend(json.loads(line) for line in file if line.strip())
    assert len(events) == len({(row["date"], row["market"]) for row in events})
    report = evaluate(events, json.loads(args.adaptive.read_text(encoding="utf-8-sig")))
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
