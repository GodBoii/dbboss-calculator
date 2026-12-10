"""Check date-specific V2 skill against shuffled whole dates with matching markets."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np

from close_group_calibration import pooled_present
from open_offsets import fixture_index
from study import MODES, Event, compare, load_chart, ordinal, pick_arrays, read_ledgers


def shuffled_rows(events: list[Event], repetitions: int = 4000) -> tuple[np.ndarray, int, int]:
    days = sorted({row.day for row in events})
    indexed = {(row.day, row.market): i for i, row in enumerate(events)}
    if len(indexed) != len(events):
        raise ValueError("Expected one forecast per market and date")
    strata = {}
    markets_by_day = {day: [] for day in days}
    for row in events:
        markets_by_day[row.day].append(row.market)
    for day in days:
        point = date.fromordinal(day)
        markets = tuple(sorted(markets_by_day[day]))
        strata.setdefault((point.year, point.month, point.weekday(), markets), []).append(day)
    permutations = np.tile(np.arange(len(events), dtype=np.int32), (repetitions, 1))
    rng = np.random.default_rng(20261210)
    count = movable_dates = 0
    for (_, _, _, markets), cohort in sorted(strata.items()):
        if len(cohort) < 2:
            continue
        indexes = np.asarray([[indexed[day, market] for market in markets] for day in cohort])
        order = rng.random((repetitions, len(cohort))).argsort(axis=1)
        permutations[:, indexes.ravel()] = indexes[order].reshape(repetitions, -1)
        count += indexes.size
        movable_dates += len(cohort)
    return permutations, count, movable_dates


def baseline_picks(events, charts, panels, pool, phase, fixtures):
    output = {}
    for mode, picks in MODES.items():
        _, membership = pick_arrays(panels, mode)
        positions = {pair: i for i, pair in enumerate(picks)}
        convert = lambda pick: positions[(pick,) if mode == "single" else tuple(sorted(pick))]
        baseline = (pooled_present(events, charts, pool, membership, side=events[0].side)
                    if mode == "present" and phase != "closeAfterOpen"
                    else np.asarray([convert(row.baseline[mode]) for row in events]))
        if phase == "open" and mode in fixtures:
            for i, row in enumerate(events):
                frozen = fixtures[mode].get((row.market, row.day))
                if frozen is None:
                    continue
                if baseline[i] != convert(frozen["baseline"]):
                    raise ValueError(f"V2 fixture and replay disagree for {row.market}/{row.day}")
                baseline[i] = convert(frozen["expected"])
        output[mode] = (baseline, membership[[row.panel for row in events]])
    return output


def phase_scores(events, charts, panels, pool, phase, fixtures):
    permutations, movable, movable_dates = shuffled_rows(events)
    lookup = np.arange(len(events))
    output = {}
    for mode, (baseline, hit) in baseline_picks(events, charts, panels, pool, phase, fixtures).items():
        observed = int(hit[lookup, baseline].sum())
        simulated = hit[lookup[None, :], baseline[permutations]].sum(axis=1)
        low, high = np.quantile(simulated, [0.025, 0.975])
        p = (1 + int((simulated >= observed).sum())) / (1 + len(simulated))
        output[mode] = {"observedHits": observed, "shuffledMeanHits": float(simulated.mean()),
                        "shuffled95": [float(low), float(high)], "pOneSided": p,
                        "pBonferroniNine": min(1, 9 * p)}
    return {"panels": len(events), "movablePanels": movable, "movableDates": movable_dates, "results": output}


def earlier_week_indices(events: list[Event]) -> np.ndarray:
    indexed = {(row.market, row.day): i for i, row in enumerate(events)}
    if len(indexed) != len(events):
        raise ValueError("Expected one forecast per market and date")
    return np.asarray([[indexed.get((row.market, row.day - 7 * weeks), -1) for weeks in (1, 2, 3, 4)]
                       for row in events], dtype=np.int32)


def causal_picks(baseline: np.ndarray, previous: np.ndarray) -> dict[str, np.ndarray]:
    dated = np.where(previous >= 0, baseline[np.maximum(previous, 0)], -1)
    rules = {f"reuse-{weeks}-weeks": np.where(dated[:, weeks - 1] >= 0, dated[:, weeks - 1], baseline)
             for weeks in (1, 2, 3, 4)}
    # Prefer a strict majority of three earlier weekly picks; ties and insufficient history keep V2.
    equal = (dated[:, :, None] == dated[:, None, :]) & (dated[:, :, None] >= 0)
    counts = equal.sum(axis=2)
    winner = counts.argmax(axis=1)
    rows = np.arange(len(baseline))
    rules["three-of-four"] = np.where(counts[rows, winner] >= 3, dated[rows, winner], baseline)
    return rules


def causal_scores(events, charts, panels, pool, phase, fixtures):
    previous = earlier_week_indices(events)
    days = np.asarray([row.day for row in events])
    latest = days >= days.max() - 179
    output = {}
    for mode, (baseline, hits) in baseline_picks(events, charts, panels, pool, phase, fixtures).items():
        rules = causal_picks(baseline, previous)
        result = compare(events, hits, baseline, rules)["open" if phase == "open" else "close"]
        output[mode] = {"changed180": int((latest & (rules[result["candidate"]] != baseline)).sum()),
                        "selectionBetterThanBaseline": max(result["selectionDeltas"].values()) > 0, **result}
    return {"panels": len(events), "results": output}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--single-fixtures", required=True, type=Path)
    parser.add_argument("--absence-fixtures", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--strictly-earlier", action="store_true")
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, before = read_ledgers([args.before])
    known_header, known = read_ledgers(args.known)
    close = {(row.market, row.day): row for row in before if row.side == 1}
    if (header["sha256"] != known_header["sha256"] or header["panels"] != known_header["panels"]
            or not known_header.get("closeAfterOpen") or set(close) != {(row.market, row.day) for row in known}
            or any(row.side != 1 or row.panel != close[row.market, row.day].panel for row in known)):
        raise ValueError("Expected matched Close replay ledgers")
    after = [Event(row.market, row.day, row.side, row.panel,
                   {**row.baseline, "single": close[row.market, row.day].baseline["single"]}, row.distribution) for row in known]
    charts = load_chart(header)
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    fixtures = {"single": fixture_index(args.single_fixtures), "absent": fixture_index(args.absence_fixtures)}
    end = max(row.day for row in before)
    phases = (("open", [row for row in before if row.side == 0]), ("closeBeforeOpen", list(close.values())),
              ("closeAfterOpen", after))
    if args.strictly_earlier:
        results = {key: causal_scores(rows, charts, header["panels"], pool, key, fixtures) for key, rows in phases}
        report = {"chartSha256": header["sha256"], "rules": 5, "results": results}
        args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        return
    results = {key: phase_scores([row for row in rows if row.day >= end - 179], charts, header["panels"], pool, key, fixtures)
               for key, rows in phases}
    report = {"chartSha256": header["sha256"], "null": "shuffle full dates within year, month, weekday and matching market set",
              "start": date.fromordinal(end - 179).isoformat(), "end": date.fromordinal(end).isoformat(),
              "replicates": 4000, "results": results}
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
