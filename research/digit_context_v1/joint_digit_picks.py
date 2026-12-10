"""Measure the tradeoff between individually ranked and coherent V2 digit picks."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from close_group_calibration import pooled_present
from open_offsets import fixture_index
from study import MODES, PAIRS, PERIODS, Event, load_chart, ordinal, paired_summary, pick_arrays, read_ledgers


MODES_IN_ORDER = ("absent", "present", "single")


def bundle_candidates(panels: list[str], distribution: np.ndarray) -> dict[str, np.ndarray]:
    absence, presence, single = (pick_arrays(panels, mode)[1] for mode in MODES_IN_ORDER)
    left, right = np.asarray([(a, p) for a, absent in enumerate(PAIRS) for p, present in enumerate(PAIRS)
                              if set(absent).isdisjoint(present)]).T
    joint = distribution @ (absence[:, left] & presence[:, right])
    absence_mass = (distribution @ absence)[:, left]
    presence_mass = (distribution @ presence)[:, right]
    pick_digits = np.asarray(PAIRS)[right]
    one_mass = distribution @ single
    preferred = np.where(one_mass[:, pick_digits[:, 0]] >= one_mass[:, pick_digits[:, 1]],
                         pick_digits[:, 0], pick_digits[:, 1])
    preferred_mass = np.maximum(one_mass[:, pick_digits[:, 0]], one_mass[:, pick_digits[:, 1]])
    # Scores use equal hit rewards for each mode. The joint bonus additionally rewards all three hitting.
    individual = absence_mass + presence_mass + preferred_mass
    rows = np.arange(len(distribution))
    output = {}
    for bonus in (0, 0.5, 1, 2):
        best = (individual + bonus * joint).argmax(axis=1)
        output[f"joint-bonus-{bonus:g}"] = np.column_stack((left[best], right[best], preferred[rows, best]))
    return output


def conflict_repair(scores: list[np.ndarray], baseline: np.ndarray) -> tuple[dict[str, np.ndarray], np.ndarray]:
    masks = np.asarray([sum(1 << digit for digit in pair) for pair in PAIRS])
    rows = np.arange(len(baseline))
    left, right, single = baseline.T
    conflict = (masks[left] & (masks[right] | (1 << single))) != 0
    legal_absent = (masks[None, :] & (masks[right] | (1 << single))[:, None]) == 0
    legal_present = (masks[None, :] & masks[left, None]) == 0
    legal_single = ((1 << np.arange(10))[None, :] & masks[left, None]) == 0

    def best(score, legal, keep):
        leader = np.where(legal, score, -np.inf).argmax(axis=1)
        return np.where(legal[rows, keep], keep, leader)

    fixed_absence = np.column_stack((best(scores[0], legal_absent, left), right, single))
    fixed_presence = np.column_stack((left, best(scores[1], legal_present, right), best(scores[2], legal_single, single)))
    candidates = {"keep-present-picks": fixed_absence, "keep-absent-pair": fixed_presence}
    options = np.stack((fixed_absence, fixed_presence), axis=1)
    reward = sum(score[rows[:, None], options[:, :, i]] for i, score in enumerate(scores))
    changes = (options != baseline[:, None, :]).sum(axis=2)
    for cost in (0, 0.02, 0.05):
        winner = (reward - cost * changes).argmax(axis=1)
        candidates[f"expected-hits/change-cost-{cost:g}"] = options[rows, winner]
    return {name: np.where(conflict[:, None], picks, baseline) for name, picks in candidates.items()}, conflict


def score_phase(
    events: list[Event], panels: list[str], previous: dict, charts: dict, pool: set[str], open_phase: bool, fixtures: dict,
    repair: bool = False,
) -> dict:
    distribution = np.stack([row.distribution for row in events])
    hits = [pick_arrays(panels, mode)[1] for mode in MODES_IN_ORDER]
    outcomes = [membership[[row.panel for row in events]] for membership in hits]
    lookups = [{pick: i for i, pick in enumerate(MODES[mode])} for mode in MODES_IN_ORDER]
    rows = np.arange(len(events))
    days = np.asarray([row.day for row in events])
    base = np.column_stack((
        [lookups[0][tuple(sorted(row.baseline["absent"]))] for row in events],
        pooled_present(events, charts, pool, hits[1], side=0) if open_phase else
        [lookups[1][tuple(sorted(row.baseline["present"]))] for row in events],
        [row.baseline["single"] if open_phase else previous[row.market, row.day].baseline["single"] for row in events],
    ))
    if repair:
        scores = [distribution @ membership for membership in hits]
        if not open_phase:
            scores[2] = np.stack([previous[row.market, row.day].distribution for row in events]) @ hits[2]
        candidates, conflict = conflict_repair(scores, base)
    else:
        candidates = bundle_candidates(panels, distribution)

    def hit_columns(picks):
        return np.column_stack([outcomes[i][rows, picks[:, i]] for i in range(3)])

    base_hits = hit_columns(base)
    selection = (days >= ordinal(PERIODS["selection"][0])) & (days < ordinal(PERIODS["selection"][1]))
    gains = {name: int(hit_columns(picks)[selection].sum()) - int(base_hits[selection].sum())
             for name, picks in candidates.items()}
    chosen = max(gains, key=gains.get)
    hits_selected = hit_columns(candidates[chosen])

    def summary(mask, original, selected=hits_selected):
        old, new = original[mask], selected[mask]
        return {mode: paired_summary(days[mask], old[:, i], new[:, i]) for i, mode in enumerate(MODES_IN_ORDER)} | {
            "allThree": paired_summary(days[mask], old.all(axis=1), new.all(axis=1))}

    results = {"candidate": chosen, "selectionNetHitsAcrossModes": gains,
               "periods": {name: summary((days >= ordinal(start)) & (days < ordinal(end)), base_hits)
                           for name, (start, end) in PERIODS.items()},
               "rolling": {width: summary(days >= days.max() - width + 1, base_hits) for width in (7, 30, 90, 180)}}
    if repair:
        results["conflictCoverage"] = {width: int((conflict & (days >= days.max() - width + 1)).sum())
                                       for width in (7, 30, 90, 180)}
    if open_phase:
        late = days >= ordinal("2026-11-27")
        released = base.copy()
        for i in rows[late]:
            key = events[i].market, events[i].day
            absence = fixtures["absent"][key]
            single = fixtures["single"][key]
            if base[i, 0] != lookups[0][tuple(sorted(absence["baseline"]))] or base[i, 2] != single["baseline"]:
                raise ValueError(f"Replay and release fixtures disagree at {key}")
            released[i, 0] = lookups[0][tuple(sorted(absence["expected"]))]
            released[i, 2] = single["expected"]
        released_hits = hit_columns(released)
        if repair:
            released_rules, released_conflict = conflict_repair(scores, released)
            results["lateReplayVsReleasedFits"] = summary(late, released_hits, hit_columns(released_rules[chosen]))
            results["lateReleasedConflicts"] = int((late & released_conflict).sum())
        else:
            results["lateReplayVsReleasedFits"] = summary(late, released_hits)
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--single-fixtures", required=True, type=Path)
    parser.add_argument("--absence-fixtures", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--repair-conflicts", action="store_true")
    parser.add_argument("confirmed", nargs="+", type=Path)
    args = parser.parse_args()
    header, before = read_ledgers([args.before])
    known_header, after = read_ledgers(args.confirmed)
    previous = {(row.market, row.day): row for row in before if row.side == 1}
    if (header.get("closeAfterOpen") or not known_header.get("closeAfterOpen")
            or header["sha256"] != known_header["sha256"] or header["panels"] != known_header["panels"]
            or set(previous) != {(row.market, row.day) for row in after}
            or any(row.side != 1 or row.panel != previous[row.market, row.day].panel for row in after)):
        raise ValueError("Expected matched Close ledgers with the same chart and panel order")
    panels = header["panels"]
    charts = load_chart(header)
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    fixtures = {"absent": fixture_index(args.absence_fixtures), "single": fixture_index(args.single_fixtures)}
    with threadpool_limits(limits=4):
        results = {name: score_phase(events, panels, previous, charts, pool, is_open, fixtures, args.repair_conflicts)
                   for name, events, is_open in (("open", [row for row in before if row.side == 0], True),
                                                 ("confirmedOpenClose", after, False))}
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "results": results}, indent=2) + "\n",
                           encoding="utf-8")


if __name__ == "__main__":
    main()
