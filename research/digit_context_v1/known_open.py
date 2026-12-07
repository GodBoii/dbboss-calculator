"""Compare V2 Close digit picks with challengers that use the confirmed Open panel."""

import argparse
import json
from pathlib import Path

import numpy as np

from study import MODES, Event, compare, load_chart, pick_arrays, read_ledgers


def index_pick(pick: int | list[int], choices: tuple) -> int:
    digits = (pick,) if isinstance(pick, int) else tuple(sorted(pick))
    return choices.index(digits)


def smoothed_lift(labels: np.ndarray, condition: np.ndarray, prior_strength: int) -> np.ndarray:
    overall = labels.mean(axis=0)
    count = condition.sum(axis=0)
    return ((labels * condition).sum(axis=0) - count * overall) / (count + prior_strength)


def historical_relationships(
    market: str, day: int, opened: int, charts: dict, overlap: np.ndarray, hits: np.ndarray,
    kinds: np.ndarray, suttas: np.ndarray,
) -> dict[str, np.ndarray]:
    source = {}
    for name, chart in charts.items():
        start, stop = chart.days.searchsorted([day - 730, day])
        source[name] = chart.panels[start:stop]
    local = source[market]
    pooled = np.concatenate(list(source.values()))
    open_pool, close_pool = pooled.T
    open_local, close_local = local.T
    overlap_pool = overlap[open_pool] == overlap[opened]
    overlap_local = overlap[open_local] == overlap[opened]
    similar = (kinds[open_pool] == kinds[opened]) & (suttas[open_pool] == suttas[opened])
    return {
        "pooled-open-overlap": smoothed_lift(hits[close_pool], overlap_pool, 150),
        "local-open-overlap": smoothed_lift(hits[close_local], overlap_local, 100),
        "pooled-open-kind-sutta": smoothed_lift(hits[close_pool], similar[:, None], 150),
    }


def evaluate(
    pre: dict[tuple[str, int], Event], known: list[Event], panels: list[str], charts: dict, mode: str,
) -> dict:
    overlap, hits = pick_arrays(panels, mode)
    kinds = np.array([len(set(panel)) for panel in panels])
    suttas = np.array([sum(map(int, panel)) % 10 for panel in panels])
    choices = MODES[mode]
    targets, baseline, before_controls, candidates = [], [], [], {}
    for event in known:
        before = pre[event.market, event.day]
        chart = charts[event.market]
        index = chart.days.searchsorted(event.day)
        if index >= len(chart.days) or chart.days[index] != event.day or event.panel != before.panel:
            raise ValueError(f"Missing or conflicting paired result for {event.market} / {event.day}")
        opened, closed = chart.panels[index]
        if closed != event.panel or event.side != 1:
            raise ValueError(f"Replay does not contain the verified Close for {event.market} / {event.day}")
        known_scores = event.distribution @ hits
        before_scores = before.distribution @ hits
        known_raw = int(known_scores.argmax())
        control = index_pick(before.baseline[mode] if mode == "single" else event.baseline[mode], choices)
        reference = before_scores if mode == "single" else known_scores
        reference_raw = int(reference.argmax())
        targets.append(hits[closed])
        baseline.append(control)
        before_controls.append(index_pick(before.baseline[mode], choices))
        if mode == "single":
            candidates.setdefault("known-open-marginal", []).append(known_raw)
        for weight in (0.25, 0.5, 0.75):
            scores = weight * before_scores + (1 - weight) * known_scores
            best = int(scores.argmax())
            candidates.setdefault(f"pre-weight-{weight:g}", []).append(control if best == reference_raw else best)
        adjustments = historical_relationships(event.market, event.day, opened, charts, overlap, hits, kinds, suttas)
        for name, adjustment in adjustments.items():
            for strength in (0.5, 1.0, 2.0):
                best = int((known_scores + strength * adjustment).argmax())
                candidates.setdefault(f"{name}/{strength:g}", []).append(control if best == reference_raw else best)
    tables = compare(known, np.stack(targets), np.asarray(baseline),
                     {name: np.asarray(picks) for name, picks in candidates.items()})
    if mode != "single":
        tables["beforeOpenControl"] = compare(known, np.stack(targets), np.asarray(before_controls),
                                               {"current-adjusted-v2": np.asarray(baseline)})["combined"]
    return tables


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, prior = read_ledgers([args.before])
    known_header, known = read_ledgers(args.known)
    if known_header["sha256"] != header["sha256"] or not known_header.get("closeAfterOpen"):
        raise ValueError("Expected paired pre-Open and after-Open ledgers from the same chart")
    pre = {(event.market, event.day): event for event in prior if event.side == 1}
    if set(pre) != {(event.market, event.day) for event in known}:
        raise ValueError("The pre-Open and after-Open ledgers must contain the same set of Close outcomes")
    charts = load_chart(header)
    results = {"sha256": header["sha256"], "results": {}}
    for mode in MODES:
        results["results"][mode] = evaluate(pre, known, header["panels"], charts, mode)
        print(f"{mode}: {len(known)} matched Close outcomes", flush=True)
    args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
