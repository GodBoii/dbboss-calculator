"""Test digit presence, joint absence, and their effect on fixed-size panel lists."""

import argparse
import json
from itertools import combinations
from pathlib import Path

import numpy as np

from study import BITS, KIND, PANELS
from top40_probability_budget import forecast
from top40_specialists import select_tail
from top40_transition import PERIODS


PAIRS = np.array(list(combinations(range(10), 2)))
ABSENT = (BITS[:, PAIRS[:, 0]] == 0) & (BITS[:, PAIRS[:, 1]] == 0)


def corrections(days: np.ndarray, markets: np.ndarray, predicted: np.ndarray, observed: np.ndarray,
                span: int, local: bool) -> np.ndarray:
    """Shrink observed-minus-expected differences toward zero and pool across markets."""
    adjustment = np.zeros(predicted.shape)
    error = observed - predicted
    for day in np.unique(days):
        previous = (days < day) & (days >= day - span)
        pooled = error[previous].sum(axis=0) / (previous.sum() + 100)
        today = days == day
        if not local:
            adjustment[today] = pooled
            continue
        for market in np.unique(markets[today]):
            same = markets == market
            prior = previous & same
            adjustment[today & same] = (error[prior].sum(axis=0) + 60 * pooled) / (prior.sum() + 60)
    return adjustment


def evaluate(events: list[dict], channel: str) -> dict:
    dates = np.array([row["date"] for row in events])
    days = dates.astype("datetime64[D]").astype(int)
    markets = np.array([row["market"] for row in events])
    actual = np.array([row["actual"][channel != "open"] for row in events])
    p = np.array([row[channel]["probabilities"] for row in events])
    assert p.shape == (len(events), len(PANELS)) and np.all(p > 0)
    base = np.array([row[channel]["experts"]["sp30"] for row in events])
    sp = np.array([row[channel]["specialistCopies"]["sp"] for row in events])
    dp = np.array([row[channel]["specialistCopies"]["dp"] for row in events])
    base40 = np.array([row[channel]["experts"]["production40"] for row in events])
    legacy = np.array([row[channel]["hits"]["merged60"] for row in events], dtype=bool)
    present, absent = p @ BITS, p @ ABSENT
    actual_present, actual_absent = BITS[actual], ABSENT[actual]
    rows = np.arange(len(events))
    true_sp, true_dp = KIND[actual] == 3, KIND[actual] == 2
    baseline = {
        "present1": actual_present[rows, present.argmax(axis=1)].astype(bool),
        "absent2": actual_absent[rows, absent.argmax(axis=1)],
        "top40": (base40 == actual[:, None]).any(axis=1),
        "sp30": (sp == actual[:, None]).any(axis=1),
        "dp20": (dp == actual[:, None]).any(axis=1),
        "legacy60": legacy,
    }
    assert np.array_equal(baseline["top40"], [row[channel]["hits"]["production40"] for row in events])
    top10 = base[:, :10]
    top_hits = (top10 == actual[:, None]).any(axis=1)

    def summarize(outcomes: dict) -> dict:
        report = {}
        for name, (start, end) in PERIODS.items():
            block = (dates >= start) & (dates < end)
            assert block.any()
            report[name] = {}
            for metric, hit in outcomes.items():
                subset = block & (true_sp if metric == "sp30" else true_dp if metric == "dp20" else True)
                reference = baseline[metric]
                report[name][metric] = {"draws": int(subset.sum()), "hits": int((subset & hit).sum()),
                                        "base": int((subset & reference).sum()),
                                        "wins": int((subset & hit & ~reference).sum()), "losses": int((subset & ~hit & reference).sum())}
            report[name]["top40"]["old60"] = int((block & legacy).sum())
        return report

    recipes = []
    for span in (60, 120):
        for local in (False, True):
            present_error = corrections(days, markets, present, actual_present, span, local)
            # Joint pair absence uses the actual panel membership of both digits.
            absent_error = corrections(days, markets, absent, actual_absent, span, local)
            for shrink in (0.5, 1.0):
                one = (present + shrink * present_error).argmax(axis=1)
                two = (absent + shrink * absent_error).argmax(axis=1)
                one_hit, two_hit = actual_present[rows, one].astype(bool), actual_absent[rows, two]
                for present_weight, absent_weight in ((0, 0), (0.15, 0), (0, 0.15), (0.15, 0.15), (0.4, 0.4)):
                    use_signal = present_weight > 0 or absent_weight > 0
                    score = np.log(p) + present_weight * BITS[:, one].T + absent_weight * ABSENT[:, two].T
                    panel = (forecast(score, base40, 32) == actual[:, None]).any(axis=1) if use_signal else baseline["top40"]
                    sp_hit = (select_tail(score, sp, top10, 3, 26) == actual[:, None]).any(axis=1) if use_signal else baseline["sp30"]
                    dp_hit = (select_tail(score, dp, top10, 2, 16) == actual[:, None]).any(axis=1) if use_signal else baseline["dp20"]
                    outcomes = {"present1": one_hit, "absent2": two_hit, "top40": panel,
                                "sp30": sp_hit, "dp20": dp_hit, "legacy60": top_hits | sp_hit | dp_hit}
                    recipes.append(dict(span=span, local=local, shrink=shrink, present_weight=present_weight,
                                        absent_weight=absent_weight, periods=summarize(outcomes)))

    def gain(rule, period, metric):
        values = rule["periods"][period][metric]
        return values["wins"] - values["losses"]

    selected = {}
    for metric in ("present1", "absent2", "top40", "sp30", "dp20", "legacy60"):
        candidates = [r for r in recipes if gain(r, "development", metric) >= 0 and gain(r, "selection", metric) > 0]
        selected[metric] = max(candidates, key=lambda r: (gain(r, "selection", metric), gain(r, "development", metric)), default=None)
    return {"baseline": summarize(baseline), "selected": selected, "variants": recipes}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    events = []
    seen = {}
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as source:
            header = json.loads(next(source))
            key = (header["start"], header["end"], header["shards"], json.dumps(header["sources"]))
            shards = seen.setdefault(key, set())
            assert header["shard"] not in shards
            shards.add(header["shard"])
            events.extend(json.loads(line) for line in source if line.strip())
    assert all(shards == set(range(key[2])) for key, shards in seen.items())
    assert len(events) == len({(row["market"], row["date"]) for row in events})
    result = {channel: evaluate(events, channel) for channel in ("open", "close", "known")}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
