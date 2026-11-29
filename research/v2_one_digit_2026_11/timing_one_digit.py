"""Compare one-digit forecasts across V2 information cutoffs and call coverage."""
from __future__ import annotations

import argparse
import gzip
import itertools
import json
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from long_history_one_digit import paired
from one_digit_study import date_number, read_inputs, standardize, values

CHANNELS = ("open", "close_pre", "close_known")
BUFFERS = (15, 45, 75)
WEIGHTS = (.1, .25, .5, .75, 1.)
PERIODS = (
    ("selection", "2025-07-01", "2026-01-01"),
    ("early", "2026-01-01", "2026-07-03"),
    ("late", "2026-07-03", "2026-12-01"),
    ("november", "2026-11-01", "2026-12-01"),
    ("all checks", "2026-01-01", "2026-12-01"),
)


def feature_rows(charts: dict, keys: list, timings: dict, buffer: int, channel: str) -> np.ndarray:
    market_names = sorted(charts)
    identity = np.eye(len(market_names))
    mask_digit = np.eye(10)
    side = int(channel != "open")
    known = channel == "close_known"
    # Sort scheduled events once. The target market is handled separately.
    ordered = sorted((timings[market][slot], market, panel_side)
                     for market in market_names
                     for panel_side, slot in enumerate(("openMinutes", "closeMinutes")))
    cached_day = None
    same_day = {}
    output = []
    for day, market, observed_open in keys:
        if day != cached_day:
            same_day = {}
            for name, (days, obs, summed) in charts.items():
                pos = int(np.searchsorted(days, day))
                if pos < len(days) and days[pos] == day:
                    same_day[name] = (obs[pos], summed[pos])
            cached_day = day
        days, outcomes, summed = charts[market]
        pos = int(np.searchsorted(days, day))
        past = outcomes[:pos]
        assert len(past) >= 180 and days[pos - 1] < day
        local_prior = (past[-500:, side].sum(axis=0) + 30 * .27) / (min(len(past), 500) + 30)
        timing = timings[market]
        cutoff = timing["closeMinutes" if known else "openMinutes"] - buffer
        sources = [(name, source_side) for clock, name, source_side in ordered
                   if name != market and clock < cutoff and name in same_day]
        source = [same_day[name][0][source_side] for name, source_side in sources]
        earlier = np.stack(source) if source else np.empty((0, 10))
        source_total = earlier.sum(axis=0)
        latest = earlier[-1] if len(earlier) else np.zeros(10)
        previous = earlier[-2] if len(earlier) >= 2 else np.zeros(10)
        x = [local_prior, past[-1, side], past[-1, 1 - side], past[-5:, side].mean(axis=0),
             past[-45:, side].mean(axis=0), (source_total + 15 * local_prior) / (len(earlier) + 15),
             (earlier[-4:].sum(axis=0) + 4 * local_prior) / (min(len(earlier), 4) + 4),
             latest, previous, source_total, np.full(10, len(earlier))]
        # Only historical cases complete before this forecast may estimate the Open-to-Close relation.
        if known:
            open_vector, open_sum = observed_open
            open_d = np.flatnonzero(open_vector)
            assert len(open_d) > 0
            x.extend([
                open_vector, np.roll(open_vector, 5), np.roll(open_vector, 1), np.roll(open_vector, -1),
                np.eye(10)[open_sum], np.full(10, len(open_d)),
            ])
            for window in (90, 500):
                old_open = past[-window:, 0]
                old_close = past[-window:, 1]
                comparisons = [
                    old_open == open_vector,
                    (summed[pos - len(old_open):pos, 0] == open_sum)[:, None],
                    (old_open @ open_vector >= 2)[:, None],
                    (old_open.sum(axis=1) == len(open_d))[:, None],
                ]
                for comp in comparisons:
                    x.append(((old_close * comp).sum(axis=0) + 35 * local_prior) / (comp.sum(axis=0) + 35))
        context = np.concatenate([identity[market_names.index(market)], np.eye(7)[(day + 3) % 7]])
        output.append(np.column_stack([*x, mask_digit, np.tile(context, (10, 1))]))
    return np.stack(output).astype(np.float32)


def prepare(history: dict) -> tuple:
    charts, train_by_key = {}, {}
    for market, rows in history.items():
        day, op, cl = zip(*rows, strict=True)
        observed = np.stack([[values(panel) for panel in side] for side in (op, cl)], axis=1)
        summed = np.stack([[sum(map(int, panel)) % 10 for panel in side] for side in (op, cl)], axis=1)
        days = np.array(day)
        assert np.all(np.diff(days) > 0)
        charts[market] = (days, observed, summed)
        for i in range(180, len(days)):
            d = int(days[i])
            if date_number("2022-01-01") <= d and (d + 3) % 7 < 4:
                train_by_key[d, market] = ((observed[i, 0], summed[i, 0]), observed[i])
    ordered = sorted(train_by_key)
    train_keys = [(day, market, train_by_key[day, market][0]) for day, market in ordered]
    train_labels = np.stack([train_by_key[key][1] for key in ordered])
    return charts, train_keys, train_labels


def calculate_scores(dates: np.ndarray, input_dates: np.ndarray, train_x: np.ndarray,
                     train_y: np.ndarray, x: np.ndarray) -> dict:
    # Quarterly freezes keep all labels in the fold out of fitting.
    result = {key: np.full(x.shape[:2], np.nan) for key in ("ridge-style logistic", "shallow tree ensemble")}
    starts = ("2025-07-01", "2025-10-01", "2026-01-01", "2026-04-01",
              "2026-07-01", "2026-10-01", "2027-01-01")
    for start, stop in zip(starts[:-1], starts[1:], strict=True):
        t = (dates >= start) & (dates < stop)
        fit = input_dates < date_number(start)
        assert np.all(input_dates[fit] < date_number(start))
        for name in result:
            if name == "ridge-style logistic":
                model = make_pipeline(StandardScaler(), LogisticRegression(C=.02, max_iter=220))
            else:
                model = HistGradientBoostingClassifier(max_iter=55, learning_rate=.06, max_leaf_nodes=7,
                                                        min_samples_leaf=300, l2_regularization=15, random_state=612)
            model.fit(train_x[fit].reshape(-1, train_x.shape[2]), train_y[fit].ravel())
            result[name][t] = model.predict_proba(x[t].reshape(-1, x.shape[2]))[:, 1].reshape(-1, 10)
    assert all(np.isfinite(s).all() for s in result.values())
    return result


def hit(scores: np.ndarray, actual: np.ndarray) -> np.ndarray:
    return actual[np.arange(len(scores)), scores.argmax(axis=1)]


def selection(gains: np.ndarray, iso: np.ndarray) -> tuple[int, int]:
    first = (iso < "2025-10-01")
    second = (iso >= "2025-10-01") & (iso < "2026-01-01")
    parts = [int(gains[mask].sum()) for mask in (first, second)]
    return min(parts), sum(parts)


def coverage(scores: np.ndarray, iso: np.ndarray, outcomes: np.ndarray) -> dict:
    validation = iso < "2026-01-01"
    check = ~validation
    confidence = scores.max(axis=1)
    margin = np.diff(np.sort(scores, axis=1)[:, -2:], axis=1)[:, 0]
    scores_hit = hit(scores, outcomes)
    out = {}
    for name, signal in (("max_probability", confidence), ("margin", margin)):
        rows = {}
        for fraction in (1., .75, .5, .25, .1, .05):
            frozen_threshold = float(np.quantile(signal[validation], 1 - fraction)) if fraction < 1 else 0.
            eligible = check & (signal >= frozen_threshold)
            rows[str(fraction)] = {"calls": int(eligible.sum()), "scored": int(check.sum()),
                                   "hits": int(scores_hit[eligible].sum()), "threshold": frozen_threshold}
        out[name] = rows
    return out


def research(events: list, history: dict, known: dict, timings: dict, output: Path) -> None:
    charts, train_keys, train_labels = prepare(history)
    input_dates = np.array([row[0] for row in train_keys])
    summary = {}
    for channel in CHANNELS:
        target = [row for row in events if row[2] == ("open" if channel == "open" else "close")]
        iso = np.array([row[0] for row in target])
        keys = []
        for day, market, _, actual, _ in target:
            item = known[day, market]
            assert len(item["open"]) == 3
            if channel != "open":
                assert item["outputs"]["close"]["actual"] == actual
            if channel == "open":
                assert item["open"] == actual
            panel = item["open"]
            keys.append((date_number(day), market, (values(panel), sum(map(int, panel)) % 10) if channel == "close_known" else None))
        observed = np.stack([values(row[3]) for row in target])
        blind = np.array([row[4] for row in target])
        base = np.array([known[row[0], row[1]]["outputs"]["close"]["marginal"] for row in target]) if channel == "close_known" else blind
        base_hit = hit(base, observed)
        methods = {"V2 at matched timing": base_hit}
        weights_z = standardize(base)
        score_bank = {}
        for gap in BUFFERS:
            x = feature_rows(charts, keys, timings, gap, channel)
            train_x = feature_rows(charts, train_keys, timings, gap, channel)
            predictions = calculate_scores(iso, input_dates, train_x, train_labels[:, int(channel != "open")], x)
            for name, score in predictions.items():
                z = standardize(score)
                score_bank[f"{name} / {gap}m"] = z
                for weight in WEIGHTS:
                    methods[f"{name} / {gap}m buffer / {weight:g}"] = hit((1 - weight) * weights_z + weight * z, observed)
            print(f"{channel}: completed {gap}-minute buffer", flush=True)
        np.savez_compressed(output.with_name(f"timing-{channel}-scores.npz"), **score_bank)
        finalist = max(methods, key=lambda name: selection(methods[name] - base_hit, iso))
        masks = {label: (iso >= start) & (iso < stop) for label, start, stop in PERIODS}
        summary[channel] = {
            "rules": len(methods) - 1,
            "finalist": finalist,
            "baseline_hits": {name: int(base_hit[m].sum()) for name, m in masks.items()},
            "all_rules": {key: {name: paired(h, base_hit, m, iso) for name, m in masks.items()}
                          for key, h in methods.items()},
            "coverage": coverage(base, iso, observed),
        }
        if channel == "close_known":
            summary[channel]["known_open_vs_blind"] = {
                name: paired(base_hit, hit(blind, observed), m, iso) for name, m in masks.items()}
    output.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    for key, report in summary.items():
        print(key, report["finalist"], report["all_rules"][report["finalist"]]["all checks"],
              report["coverage"]["max_probability"]["0.1"], flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("source", "before", "after", "timings", "output"):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    events, history, _ = read_inputs(args.source, args.before)
    with gzip.open(args.after, "rt", encoding="utf-8") as handle:
        rows = [json.loads(line) for line in handle]
    known = {(row["iso"], row["market"]): row for row in rows}
    assert len(known) == len(rows) == len(events) // 2
    timings = json.loads(args.timings.read_text(encoding="utf-8"))
    research(events, history, known, timings, args.output)


if __name__ == "__main__":
    main()
