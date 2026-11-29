"""Test source-specific cross-market links against the fitted fixed-60 Close list."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from context_replay import CHANNELS, DIGIT_COUNTS, KIND, ROOT, SUTTA_HOT, read_schedule, shortlist, standardized
from study import load_history, load_replay, paired_date_interval, rotation_control

SP_IDS = np.flatnonzero(KIND == 3)


def evidence(history: dict[str, np.ndarray], schedule: dict[str, tuple[int, int]],
             events: list[dict], known: bool) -> dict[str, np.ndarray]:
    names = tuple(history)
    matrices = {}
    projections = {}
    for source in names:
        for target in names:
            if source == target:
                continue
            own, other = history[target], history[source]
            common = np.intersect1d(own[:, 0], other[:, 0])
            matched = own[np.searchsorted(own[:, 0], common), 3]
            rows = other[np.searchsorted(other[:, 0], common)]
            for day_lag in (0, 1):
                if day_lag:
                    dates = own[:, 0]
                    previous = np.searchsorted(other[:, 0], dates) - 1
                    present = (previous >= 0) & (dates - other[previous, 0] <= 3)
                    joined = other[previous[present]]
                    observed = own[present, 3]
                    target_dates = dates[present]
                else:
                    joined, observed, target_dates = rows, matched, common
                for source_side in (0, 1):
                    matrices[target, source, day_lag, source_side] = (target_dates, joined[:, 2 + source_side], observed)
    for event in events:
        day = date.fromisoformat(event["iso"]).toordinal()
        target = event["market"]
        open_time, close_time = schedule[target]
        deadline = (open_time + close_time) // 2 if known else open_time
        for lag, delay in ((0, 30), (0, 60), (1, 0)):
            digit, sutta = np.zeros(len(SP_IDS)), np.zeros(len(SP_IDS))
            links = 0
            for source, other in history.items():
                if source == target:
                    continue
                index = np.searchsorted(other[:, 0], day) - lag
                if index < 0 or index >= len(other):
                    continue
                available = day - other[index, 0]
                if (lag == 0 and available != 0) or (lag == 1 and not 1 <= available <= 3):
                    continue
                for side, scheduled in enumerate(schedule[source]):
                    if lag == 0 and scheduled + delay >= deadline:
                        continue
                    dates, inputs, outputs = matrices[target, source, lag, side]
                    end = np.searchsorted(dates, day)
                    start = max(0, end - 420)
                    if end - start < 60:
                        continue
                    observed_in, observed_out = inputs[start:end], outputs[start:end]
                    clue = other[index, 2 + side]
                    for embedding, totals in ((DIGIT_COUNTS, digit), (SUTTA_HOT, sutta)):
                        table = embedding[observed_in].T @ embedding[observed_out]
                        expected = np.outer(table.sum(axis=1), table.sum(axis=0)) / table.sum()
                        lift = np.log((table + 50) / (expected + 50))
                        totals += embedding[SP_IDS] @ lift.T @ embedding[clue]
                    links += 1
            key = f"lag{lag}_delay{delay}"
            vectors = projections.setdefault(key, [])
            vectors.append(np.stack((digit, sutta)) / max(1, links))
    return {key: np.array(values) for key, values in projections.items()}


def score(events: list[dict], reference: list[dict], history: dict, schedule: dict, known: bool) -> dict:
    channel = "close_known" if known else "close_pre"
    prior = {(row["date"], row["market"]): row["indices"] for row in reference}
    expected = np.array([event["outputs"][channel]["actual"] for event in events])
    days = np.array([event["iso"] for event in events])
    months = days.astype("U7")
    periods = (days < "2026-09-01", months == "2026-09", months == "2026-10", months == "2026-11")
    orders = [list(dict.fromkeys(prior[event["iso"], event["market"]] + event["outputs"][channel]["full"]))
              for event in events]
    baseline = np.array([prior[event["iso"], event["market"]] for event in events])
    hit = (baseline == expected[:, None]).any(axis=1)
    base_score = 1 - 2 * np.argsort(orders, axis=1)[:, SP_IDS] / 219
    features = evidence(history, schedule, events, known)
    families = {"same_day": features["lag0_delay30"], "prior_day": features["lag1_delay0"],
                "combined": (features["lag0_delay30"] + features["lag1_delay0"]) * 0.5}
    slow = {**families, "same_day": features["lag0_delay60"],
            "combined": (features["lag0_delay60"] + features["lag1_delay0"]) * 0.5}
    candidates = []
    for name, matrix in families.items():
        for relation in ("digit", "sutta", "both"):
            picks = 0 if relation == "digit" else 1
            base = matrix.mean(axis=1) if relation == "both" else matrix[:, picks]
            delayed = slow[name].mean(axis=1) if relation == "both" else slow[name][:, picks]
            for weight in (0.03, 0.08, 0.15):
                chosen = shortlist(base_score + weight * standardized(base), expected, SP_IDS)
                stress = shortlist(base_score + weight * standardized(delayed), expected, SP_IDS)
                gains = [int(chosen[m].sum() - hit[m].sum()) for m in periods]
                candidates.append((name, relation, weight, gains, chosen, stress))
    eligible = [candidate for candidate in candidates if candidate[3][0] >= 0 and candidate[3][1] > 0]
    winner = max(eligible, key=lambda item: (item[3][1], item[3][0]), default=None)
    held = periods[2] | periods[3]
    selected, delayed = (hit, hit) if winner is None else winner[-2:]
    delta = selected[held].astype(int) - hit[held].astype(int)
    return {"baseline": [int(hit[m].sum()) for m in periods], "selected": None if winner is None else list(winner[:3]),
            "hits": [int(selected[m].sum()) for m in periods], "delayed": [int(delayed[m].sum()) for m in periods],
            "held_p": rotation_control(delta, days[held]), "interval_pp": paired_date_interval(delta, days[held]),
            "candidates": [list(candidate[:4]) for candidate in candidates]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("replay", "history", "fitted_reference", "output"):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    events, history = load_replay(args.replay), load_history(args.history)
    schedule = read_schedule(ROOT / "src/lib/market-schedule.ts")
    reference = json.loads(args.fitted_reference.read_text(encoding="utf-8-sig"))
    results = {channel: score(events, reference[channel], history, schedule, channel == "close_known")
               for channel in CHANNELS}
    for channel, result in results.items():
        print(channel, result["selected"], result["baseline"], result["hits"], result["delayed"], flush=True)
    args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
