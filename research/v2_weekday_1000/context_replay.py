"""Challenge the fitted Close shortlist with time-aware and nonlinear models."""

import argparse
import json
import re
from datetime import date
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier

from learn_joint import START, TRAIN_END, fit
from structure import type_order
from study import BITS, DIGITS, KIND, SUTTA, coverage_order, load_history, load_replay
from study import paired_date_interval, rotation_control

ROOT = Path(__file__).resolve().parents[2]
CHANNELS = ("close_pre", "close_known")
PANEL_COUNT = 220
PANEL_IDS = np.arange(PANEL_COUNT)
SUTTA_HOT = np.eye(10)[SUTTA]
KIND_HOT = np.eye(3)[KIND - 1]
DIGIT_COUNTS = np.eye(10)[DIGITS].sum(axis=1)
PAIR_IDS = np.stack([10 * np.minimum(DIGITS[:, a], DIGITS[:, b]) + np.maximum(DIGITS[:, a], DIGITS[:, b])
                     for a, b in ((0, 1), (0, 2), (1, 2))], axis=-1)
PAIR_COUNTS = np.eye(100)[PAIR_IDS].sum(axis=1)
MULTIPLICITY = np.choose(KIND - 1, [1, 3, 6])


def read_schedule(path: Path) -> dict[str, tuple[int, int]]:
    document = path.read_text(encoding="utf-8")
    pattern = r'^\s*(?:"([^"]+)"|([\w]+)): \{ openMinutes: (\d+) \* 60(?: \+ (\d+))?, closeMinutes: (\d+) \* 60(?: \+ (\d+))? \}'
    return {quoted or simple: (int(oh) * 60 + int(om or 0), int(ch) * 60 + int(cm or 0))
            for quoted, simple, oh, om, ch, cm in re.findall(pattern, document, re.MULTILINE)}


def frequencies(panels: np.ndarray, size: int = PANEL_COUNT) -> np.ndarray:
    return np.bincount(panels, minlength=size)


def recency(panels: np.ndarray) -> np.ndarray:
    latest = np.full(PANEL_COUNT, -1)
    np.maximum.at(latest, panels, np.arange(len(panels)))
    return np.log1p(len(panels) - 1 - latest)


def standardized(values: np.ndarray) -> np.ndarray:
    return np.clip((values - values.mean(axis=-1, keepdims=True))
                   / np.maximum(0.05, values.std(axis=-1, keepdims=True)), -4, 4)


def relation_scores(previous: np.ndarray, following: np.ndarray, cue: int | None) -> list[np.ndarray]:
    if cue is None or len(previous) < 20:
        return [np.zeros(PANEL_COUNT) for _ in range(4)]
    given_digit = SUTTA[previous] == SUTTA[cue]
    given_type = KIND[previous] == KIND[cue]
    joint = DIGIT_COUNTS[previous].T @ DIGIT_COUNTS[following]
    product = np.outer(joint.sum(axis=1), joint.sum(axis=0)) / joint.sum()
    lift = np.log((joint + 40) / (product + 40))
    likelihood = DIGIT_COUNTS @ lift.T @ DIGIT_COUNTS[cue]
    return [likelihood, SUTTA_HOT @ frequencies(SUTTA[following[given_digit]], 10),
            KIND_HOT @ frequencies(KIND[following[given_type]] - 1, 3), BITS @ BITS[cue]]


class Chart:
    """Use the dated chart as a replay and make schedule proxies explicit."""

    def __init__(self, histories: dict[str, np.ndarray], schedule: dict[str, tuple[int, int]]) -> None:
        self.histories = histories
        self.schedule = schedule
        if set(histories) - set(schedule):
            raise ValueError("Missing schedule for a replay market")

    def history(self, market: str, ordinal: int) -> np.ndarray:
        values = self.histories[market]
        return values[np.searchsorted(values[:, 0], ordinal - 850):np.searchsorted(values[:, 0], ordinal)]

    def cross(self, market: str, ordinal: int, known: bool, delay: int, previous_day: bool) -> np.ndarray:
        target_open, target_close = self.schedule[market]
        # Before Open use the opening deadline. For the after-Open scenario use
        # the midpoint of the scheduled Open-to-Close interval.
        cutoff = (target_open + target_close) // 2 if known else target_open
        results: list[int] = []
        for source, history in self.histories.items():
            if source == market:
                continue
            index = np.searchsorted(history[:, 0], ordinal)
            if previous_day:
                if index and 0 < ordinal - history[index - 1, 0] <= 3:
                    results.extend(history[index - 1, 2:4])
            elif index < len(history) and history[index, 0] == ordinal:
                for side, scheduled in enumerate(self.schedule[source]):
                    if scheduled + delay < cutoff:
                        results.append(history[index, side + 2])
        return np.array(results, dtype=int)

    def encode(self, market: str, ordinal: int, weekday: int,
               open_panel: int | None, delay: int) -> np.ndarray:
        own = self.history(market, ordinal)
        recent = own[-90:, 3]
        long = own[-450:, 3]
        pool_rows = [self.history(name, ordinal)[-450:] for name in self.histories if name != market]
        pool = np.concatenate(pool_rows)
        pool_close = pool[:, 3]
        weekday_close = own[own[:, 1] == weekday, 3][-90:]
        prior_digit = (DIGIT_COUNTS[pool_close].sum(axis=0) + 100)
        prior_digit /= prior_digit.sum()
        digit_rate = DIGIT_COUNTS[long].sum(axis=0) + 600 * prior_digit
        digit_rate /= digit_rate.sum()
        pair_counts = PAIR_COUNTS[pool_close].sum(axis=0) + 75
        pair_prob = np.log(pair_counts / pair_counts.sum())
        latest = long[-1]
        long_panel = frequencies(long)
        local = [np.log(MULTIPLICITY), KIND == 1, KIND == 2, np.log1p(long_panel),
                 np.log1p(frequencies(recent)), np.log1p(frequencies(pool_close)), np.log1p(frequencies(weekday_close)),
                 DIGIT_COUNTS @ np.log(digit_rate), PAIR_COUNTS @ pair_prob, recency(long),
                 SUTTA_HOT @ frequencies(SUTTA[recent], 10), BITS @ BITS[latest],
                 BITS @ np.roll(BITS[latest], 5), np.log1p(frequencies(own[-180:, 2])),
                 KIND_HOT @ frequencies(KIND[recent] - 1, 3)]
        history_transition = relation_scores(long[:-1], long[1:], latest)
        open_transition = relation_scores(pool[:, 2], pool_close, open_panel)
        others = []
        for previous_day in (True, False):
            cue = self.cross(market, ordinal, open_panel is not None, delay, previous_day)
            others.extend([BITS @ BITS[cue].sum(axis=0),
                           PAIR_COUNTS @ PAIR_COUNTS[cue].sum(axis=0),
                           SUTTA_HOT @ frequencies(SUTTA[cue], 10),
                           frequencies(cue), KIND_HOT @ frequencies(KIND[cue] - 1, 3)])
        features = np.stack(local + history_transition + open_transition + others)
        return standardized(features).T.astype(np.float32)


def shortlist(scores: np.ndarray, actual: np.ndarray, panel_ids: np.ndarray) -> np.ndarray:
    order = np.argsort(-scores, axis=1, kind="stable")[:, :60]
    return np.any(panel_ids[order] == actual[:, None], axis=1)


def tree_scores(train: np.ndarray, actual: np.ndarray, targets: np.ndarray, leaves: int) -> np.ndarray:
    # Sample 32 distinct competitors per draw. Using a fixed seed permits exact replay.
    rng = np.random.default_rng(20261129)
    selection = np.stack([rng.choice(np.delete(np.arange(train.shape[1]), panel), 32, replace=False)
                          for panel in actual])
    row_index = np.arange(len(train))
    observed = train[row_index, actual]
    rivals = train[row_index[:, None], selection].reshape(-1, train.shape[-1])
    x = np.concatenate((observed, rivals))
    y = np.concatenate((np.ones(len(observed)), np.zeros(len(rivals))))
    model = HistGradientBoostingClassifier(max_iter=75, max_leaf_nodes=leaves, min_samples_leaf=250,
                                           l2_regularization=8, learning_rate=0.08, random_state=12)
    model.fit(x, y)
    return model.decision_function(targets.reshape(-1, targets.shape[-1])).reshape(targets.shape[:2])


def model_bank(train: np.ndarray, actual: np.ndarray, test: np.ndarray,
               late: np.ndarray) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    models = {}
    for name, width in (("history", 23), ("prior_markets", 28), ("scheduled_markets", 33)):
        x = np.ascontiguousarray(train[:, :, :width], dtype=np.float64)
        target = np.ascontiguousarray(test[:, :, :width], dtype=np.float64)
        for ridge in (0.03, 0.3):
            beta = fit(x, actual, ridge)
            models[f"logit_{name}_{ridge}"] = (target @ beta, late[:, :, :width] @ beta)
        for leaves in (7, 15):
            stacked = np.concatenate((target, late[:, :, :width]))
            score = tree_scores(x, actual, stacked, leaves)
            models[f"tree_{name}_{leaves}"] = tuple(np.split(score, 2))
    assert len(models) == 12
    for context in ("history", "prior_markets", "scheduled_markets"):
        entries = [value for name, value in models.items() if context in name]
        models[f"ensemble_{context}"] = tuple(
            np.mean([standardized(score[number]) for score in entries], axis=0) for number in (0, 1))
    entries = list(models.values())
    models["ensemble_all"] = tuple(
        np.mean([standardized(pair[number]) for pair in entries], axis=0) for number in (0, 1))
    sp = PANEL_IDS[KIND == 3]
    sp_index = np.searchsorted(sp, actual[KIND[actual] == 3])
    sp_train = train[KIND[actual] == 3][:, sp, :]
    sp_test, sp_late = test[:, sp, :], late[:, sp, :]
    for width, context in ((23, "history"), (33, "scheduled_markets")):
        x = np.ascontiguousarray(sp_train[:, :, :width], dtype=np.float64)
        targets = np.concatenate((sp_test[:, :, :width], sp_late[:, :, :width]))
        for ridge in (0.03, 0.3):
            beta = fit(x, sp_index, ridge)
            models[f"sp_logit_{context}_{ridge}"] = tuple(np.split(targets @ beta, 2))
        models[f"sp_tree_{context}_7"] = tuple(np.split(tree_scores(x, sp_index, targets, 7), 2))
    return models


def evaluate(chart: Chart, events: list[dict], channel: str, reference: list[dict]) -> dict:
    known = channel == "close_known"
    samples = [(market, int(day), int(weekday), int(op) if known else None, int(cl))
               for market, rows in chart.histories.items() for day, weekday, op, cl in rows
               if START <= day < TRAIN_END and weekday < 4]
    targets = [(event["market"], date.fromisoformat(event["iso"]).toordinal(),
                date.fromisoformat(event["iso"]).weekday(), event["open"] if known else None,
                event["outputs"][channel]["actual"]) for event in events]
    train = np.stack([chart.encode(*row[:4], 30) for row in samples])
    test = np.stack([chart.encode(*row[:4], 30) for row in targets])
    delayed = np.stack([chart.encode(*row[:4], 60) for row in targets])
    assert train.shape[-1] == 33
    actual = np.array([row[-1] for row in targets])
    dates = np.array([row["iso"] for row in events])
    months = dates.astype("U7")
    periods = (dates < "2026-09-01", months == "2026-09", months == "2026-10", months == "2026-11")
    fitted = {(row["date"], row["market"]): row["indices"] for row in reference}
    list_map = {"mixed_v2": [], "v2_sp60": [], "fitted60": []}
    base_scores = []
    for event in events:
        output = event["outputs"][channel]
        actual_fit = fitted[event["iso"], event["market"]]
        original = type_order(output, 3)
        list_map["mixed_v2"].append(coverage_order(output))
        list_map["v2_sp60"].append(original[:60])
        list_map["fitted60"].append(actual_fit)
        order = list(dict.fromkeys(actual_fit + output["full"]))
        base_scores.append(1 - 2 * np.argsort(order) / 219)
    base_scores = np.array(base_scores)
    baseline = {key: np.any(np.array(lists) == actual[:, None], axis=1) for key, lists in list_map.items()}
    models = model_bank(train, np.array([row[-1] for row in samples]), test, delayed)
    baseline_hits = baseline["fitted60"]
    candidates = []
    for name, scores in models.items():
        sp_specific = name.startswith("sp_")
        for blend in (0.25, 0.5, 1.0):
            for sp_only in ((True,) if sp_specific else (True, False)):
                panel_ids = PANEL_IDS[KIND == 3] if sp_only else PANEL_IDS
                adjusted = [standardized(values) for values in scores]
                hits, stress = [
                    shortlist((1 - blend) * base_scores[:, panel_ids]
                              + blend * (values if sp_specific else values[:, panel_ids]), actual, panel_ids)
                    for values in adjusted
                ]
                gains = [int(hits[mask].sum() - baseline_hits[mask].sum()) for mask in periods]
                candidates.append((name, blend, sp_only, gains, hits, stress))
    held = periods[2] | periods[3]
    summary = {}
    for group, predicate in (("all", lambda _: True), ("sp_specific", lambda name: name.startswith("sp_")),
                             ("no_same_day", lambda name: "scheduled" not in name
                              and name != "ensemble_all"), ("same_day_proxy", lambda name: "scheduled" in name
                              or name == "ensemble_all")):
        eligible = [item for item in candidates if predicate(item[0]) and item[3][0] >= 0 and item[3][1] > 0]
        winner = max(eligible, key=lambda item: (item[3][1], item[3][0]), default=None)
        if winner is None:
            summary[group] = None
            continue
        name, blend, sp_only, gains, hits, stress = winner
        delta = hits[held].astype(int) - baseline_hits[held].astype(int)
        summary[group] = {"model": name, "blend": blend, "sp_only": sp_only, "gains": gains,
                          "held_p": rotation_control(delta, dates[held]),
                          "held_interval_pp": paired_date_interval(delta, dates[held]),
                          "hits_by_period": [int(hits[mask].sum()) for mask in periods],
                          "delayed_hits_by_period": [int(stress[mask].sum()) for mask in periods]}
    union = np.any([item[4] for item in candidates], axis=0)
    core = np.any([baseline_hits, baseline["mixed_v2"], baseline["v2_sp60"]], axis=0)
    # True panel kind is not a legal predictor. This only measures the
    # hypothetical coverage with perfect kind knowledge and uniform within-kind probabilities.
    oracle_uniform = np.choose(KIND[actual] - 1, (1, 60 / 90, 60 / 120))
    tests = {}
    for sp_only in (True, False):
        suitable = [item for item in candidates if item[2] == sp_only]
        best = max(suitable, key=lambda item: int(item[4][held].sum()))
        tests["sp_only" if sp_only else "any_type"] = {
            "hindsight_best_held_hits": int(best[4][held].sum()),
            "hindsight_best_recipe": list(best[:3]),
        }
    return {"training": len(samples), "draws": [int(m.sum()) for m in periods],
            "baseline": {key: [int(hits[m].sum()) for m in periods] for key, hits in baseline.items()},
            "candidates": [dict(zip(("model", "blend", "sp_only", "gains"), item[:4], strict=True))
                           for item in candidates], "selected": summary, "diagnostics": tests,
            "held_actual_kind_counts": frequencies(KIND[actual[held]], 4)[1:].tolist(),
            "held_perfect_kind_uniform_expected_rate": float(oracle_uniform[held].mean()),
            "held_baseline_union_hits_over_60": int(core[held].sum()),
            "held_candidate_union_hits_over_60": int(union[held].sum())}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("history", type=Path)
    parser.add_argument("fitted_reference", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    histories = load_history(args.history)
    events = load_replay(args.replay)
    reference = json.loads(args.fitted_reference.read_text(encoding="utf-8-sig"))
    chart = Chart(histories, read_schedule(ROOT / "src/lib/market-schedule.ts"))
    result = {}
    for channel in CHANNELS:
        result[channel] = evaluate(chart, events, channel, reference[channel])
        print(channel, result[channel]["selected"], result[channel]["diagnostics"], flush=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
