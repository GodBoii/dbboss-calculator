"""Compare Close digit estimates across both forecast phases."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import BITS, KIND
from top40_digit_guidance import ABSENT
from top40_probability_budget import forecast
from top40_specialists import select_tail
from top40_transition import PERIODS


def evaluate(rows: list[dict]) -> dict:
    dates = np.array([row["date"] for row in rows])
    actual = np.array([row["actual"][1] for row in rows])
    before = np.array([row["close"]["probabilities"] for row in rows])
    after = np.array([row["known"]["probabilities"] for row in rows])
    base = np.array([row["known"]["experts"]["production40"] for row in rows])
    main = np.array([row["known"]["experts"]["sp30"][:10] for row in rows])
    sp = np.array([row["known"]["specialistCopies"]["sp"] for row in rows])
    dp = np.array([row["known"]["specialistCopies"]["dp"] for row in rows])
    old = np.array([row["known"]["hits"]["merged60"] for row in rows], dtype=bool)

    def exact(picks: np.ndarray) -> np.ndarray:
        return (picks == actual[:, None]).any(axis=1)

    def digit_pick(p: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        return (p @ BITS).argmax(axis=1), (p @ ABSENT).argmax(axis=1)

    prior_one, prior_two = digit_pick(before)
    after_one, after_two = digit_pick(after)
    reference = {"one": BITS[actual, after_one].astype(bool), "two": ABSENT[actual, after_two],
                 "top40": exact(base), "sp30": exact(sp), "dp20": exact(dp)}
    variants = []
    for open_weight in (0, 0.25, 0.5, 0.75, 1):
        choose_one, choose_two = digit_pick(before * (1 - open_weight) + after * open_weight)
        for enable in ("all", "agreement", "disagreement"):
            def gate(first: np.ndarray, second: np.ndarray) -> np.ndarray:
                if enable == "all":
                    return np.ones(len(rows), dtype=bool)
                return (first == second) if enable == "agreement" else (first != second)

            gate_one, gate_two = gate(prior_one, after_one), gate(prior_two, after_two)
            one = np.where(gate_one, choose_one, after_one)
            two = np.where(gate_two, choose_two, after_two)
            for guidance in ("one", "two", "both"):
                one_bonus = BITS[:, one].T * gate_one[:, None] if guidance != "two" else 0
                two_bonus = ABSENT[:, two].T * gate_two[:, None] if guidance != "one" else 0
                weights = np.log(after) + 0.15 * (one_bonus + two_bonus)
                active = gate_one if guidance == "one" else gate_two if guidance == "two" else gate_one | gate_two
                chosen40 = np.where(active[:, None], forecast(weights, base, 32), base)
                chosen_sp = np.where(active[:, None], select_tail(weights, sp, main, 3, 26), sp)
                chosen_dp = np.where(active[:, None], select_tail(weights, dp, main, 2, 16), dp)
                outcomes = {"one": BITS[actual, one].astype(bool), "two": ABSENT[actual, two],
                            "top40": exact(chosen40), "sp30": exact(chosen_sp), "dp20": exact(chosen_dp)}
                periods = {}
                for name, (start, end) in PERIODS.items():
                    block = (dates >= start) & (dates < end)
                    periods[name] = {"old60": int((block & old).sum()), "activated": int((block & active).sum())}
                    for metric, hits in outcomes.items():
                        eligible = block & (KIND[actual] == 3 if metric == "sp30" else KIND[actual] == 2 if metric == "dp20" else True)
                        control = reference[metric]
                        periods[name][metric] = {"draws": int(eligible.sum()), "hits": int((eligible & hits).sum()),
                                                 "base": int((eligible & control).sum()), "wins": int((eligible & hits & ~control).sum()),
                                                 "losses": int((eligible & ~hits & control).sum())}
                variants.append(dict(post_open_weight=open_weight, enable=enable, guidance=guidance, periods=periods))

    def gain(rule: dict, block: str, metric: str) -> int:
        values = rule["periods"][block][metric]
        return values["hits"] - values["base"]

    selected = {}
    for metric in reference:
        eligible = (r for r in variants if gain(r, "development", metric) >= 0 and gain(r, "selection", metric) > 0)
        selected[metric] = max(eligible, key=lambda r: (gain(r, "selection", metric), gain(r, "development", metric)), default=None)
    return {"selected": selected, "variants": variants}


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
    args.output.write_text(json.dumps(evaluate(rows), indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
