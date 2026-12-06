"""Test a coherent one-present, two-absent digit bundle against exact panel lists."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import BITS, KIND
from top40_digit_guidance import ABSENT, PAIRS
from top40_probability_budget import forecast
from top40_specialists import select_tail
from top40_transition import PERIODS


BUNDLES = [(digit, i) for digit in range(10) for i, pair in enumerate(PAIRS) if digit not in pair]
MEMBER = np.stack([BITS[:, digit].astype(bool) & ABSENT[:, pair] for digit, pair in BUNDLES], axis=1)


def evaluate(rows: list[dict], channel: str) -> dict:
    dates = np.array([row["date"] for row in rows])
    actual = np.array([row["actual"][channel != "open"] for row in rows])
    p = np.array([row[channel]["probabilities"] for row in rows])
    base = np.array([row[channel]["experts"]["production40"] for row in rows])
    main = np.array([row[channel]["experts"]["sp30"][:10] for row in rows])
    sp = np.array([row[channel]["specialistCopies"]["sp"] for row in rows])
    dp = np.array([row[channel]["specialistCopies"]["dp"] for row in rows])
    old = np.array([row[channel]["hits"]["merged60"] for row in rows], dtype=bool)

    def hit(picks: np.ndarray) -> np.ndarray:
        return (picks == actual[:, None]).any(axis=1)

    present, absent = p @ BITS, p @ ABSENT
    one, two = present.argmax(axis=1), absent.argmax(axis=1)
    reference_one, reference_two = BITS[actual, one].astype(bool), ABSENT[actual, two]
    control = {"one": reference_one, "two": reference_two, "bundle": reference_one & reference_two,
               "top40": hit(base), "sp30": hit(sp), "dp20": hit(dp)}
    bundle_indices = np.array(BUNDLES)
    recipes = []
    direct = p @ MEMBER
    marginals = present[:, bundle_indices[:, 0]] * absent[:, bundle_indices[:, 1]]
    for joint_weight in (0, 0.5, 1):
        chosen = ((1 - joint_weight) * marginals + joint_weight * direct).argmax(axis=1)
        one, two = bundle_indices[chosen].T
        for penalty in (0.1, 0.25):
            for style in ("joint", "soft"):
                bonus = MEMBER[:, chosen].T if style == "joint" else (BITS[:, one].T + ABSENT[:, two].T) / 2
                scores = np.log(p) + penalty * bonus
                results = {"one": BITS[actual, one].astype(bool), "two": ABSENT[actual, two], "bundle": MEMBER[actual, chosen],
                           "top40": hit(forecast(scores, base, 32)), "sp30": hit(select_tail(scores, sp, main, 3, 26)),
                           "dp20": hit(select_tail(scores, dp, main, 2, 16))}
                stages = {}
                for name, (start, end) in PERIODS.items():
                    block = (dates >= start) & (dates < end)
                    stages[name] = {"old60": int((block & old).sum())}
                    for metric, value in results.items():
                        mask = block & (KIND[actual] == 3 if metric == "sp30" else KIND[actual] == 2 if metric == "dp20" else True)
                        reference = control[metric]
                        stages[name][metric] = {"draws": int(mask.sum()), "hits": int((value & mask).sum()),
                                               "base": int((reference & mask).sum()), "wins": int((value & ~reference & mask).sum()),
                                               "losses": int((~value & reference & mask).sum())}
                recipes.append(dict(joint_weight=joint_weight, penalty=penalty, style=style, periods=stages))

    def gain(rule: dict, period: str, metric: str) -> int:
        values = rule["periods"][period][metric]
        return values["hits"] - values["base"]

    selected = {}
    for metric in control:
        good = (r for r in recipes if gain(r, "development", metric) >= 0 and gain(r, "selection", metric) > 0)
        selected[metric] = max(good, key=lambda r: (gain(r, "selection", metric), gain(r, "development", metric)), default=None)
    return {"selected": selected, "variants": recipes}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    args = parser.parse_args()
    rows = []
    for path in args.ledgers:
        with path.open(encoding="utf-8-sig") as stream:
            next(stream)
            rows.extend(json.loads(line) for line in stream if line.strip())
    assert len(rows) == len({(row["market"], row["date"]) for row in rows})
    assert all(any(start <= row["date"] < end for row in rows) for start, end in PERIODS.values())
    report = {phase: evaluate(rows, phase) for phase in ("open", "known")}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
