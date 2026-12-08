"""Test jointly fitted Close panel probabilities after the market's Open is known."""

import argparse
import json
from dataclasses import replace
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from panel_likelihood import candidate_picks, evaluate, fit_panels, make_context, panel_basis
from study import Event, chart_tables, compare, load_chart, ordinal, read_ledgers, read_schedule


def later_peer_features(
    events: list[Event], charts_by_date: dict[int, dict[str, np.ndarray]],
    schedule: dict[str, tuple[int, int]], pool: set[str], presence: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    slots = {}
    for market, (open_minute, close_minute) in schedule.items():
        slots[market] = sorted((minute, source, side) for source in pool if source != market
                               for side, minute in enumerate(schedule[source])
                               if open_minute <= minute < close_minute - 20)
    features, available = [], []
    for row in events:
        panels = [charts_by_date[row.day][name][side] for _, name, side in slots[row.market]
                  if name in charts_by_date[row.day]]
        available.append(bool(panels))
        features.append(np.r_[presence[panels].mean(axis=0), presence[panels[-1]]] if panels else np.zeros(20))
    return np.stack(features), np.asarray(available)


def named_peer_features(
    events: list[Event], charts_by_date: dict[int, dict[str, np.ndarray]],
    schedule: dict[str, tuple[int, int]], pool: set[str], presence: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    # Keep a distinct signal for each source market and side. Missing and late panels are zero.
    slots = [(market, side) for market in sorted(pool) for side in (0, 1)]
    out = np.zeros((len(events), len(slots), presence.shape[1] + 1))
    available = np.zeros(len(events), dtype=bool)
    prior = presence.mean(axis=0)
    for index, row in enumerate(events):
        opened, closed = schedule[row.market]
        today = charts_by_date[row.day]
        for column, (peer, side) in enumerate(slots):
            minute = schedule[peer][side]
            if peer == row.market or minute >= closed - 20 or peer not in today:
                continue
            out[index, column, :-1] = presence[today[peer][side]] - prior
            out[index, column, -1] = 1
            available[index] |= minute >= opened
    return out.reshape(len(events), -1), available


def stable_market_routes(
    events: list[Event], labels: np.ndarray, base: np.ndarray, candidates: dict[str, np.ndarray],
) -> dict:
    days = np.asarray([event.day for event in events])
    markets = np.asarray([event.market for event in events])
    train = (days >= ordinal("2026-01-01")) & (days < ordinal("2026-05-01"))
    halves = (train & (days < ordinal("2026-03-01")), train & (days >= ordinal("2026-03-01")))
    rows = np.arange(len(events))
    reference = labels[rows, base].astype(np.int8)
    outcomes = {name: labels[rows, pick].astype(np.int8) - reference for name, pick in candidates.items()}
    proposed, settings = base.copy(), {}
    for market in sorted(set(markets)):
        local = markets == market
        blocks = tuple(local & half for half in halves)
        ranked = []
        for name, delta in outcomes.items():
            gains = [int(delta[block].sum()) for block in blocks]
            changed = [int((candidates[name][block] != base[block]).sum()) for block in blocks]
            if min(gains) > 0 and min(changed) >= 10:
                ranked.append((sum(gains), min(gains), name))
        if ranked:
            _, _, selected = max(ranked)
            proposed[local & ~train] = candidates[selected][local & ~train]
            settings[market] = {"chosen": selected, "fitGains": [int(outcomes[selected][block].sum()) for block in blocks]}
    result = compare(events, labels, base, {"stable-market-route": proposed})["close"]
    result["routes"] = settings
    result["fitPeriodUsesBaseline"] = True
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--late-peers", action="store_true")
    parser.add_argument("--named-peers", action="store_true")
    parser.add_argument("--market-routing", action="store_true")
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    if args.late_peers and args.named_peers:
        parser.error("Use one peer representation per replay")
    header, known = read_ledgers(args.known)
    before_header, before = read_ledgers([args.before])
    if not header.get("closeAfterOpen") or header["sha256"] != before_header["sha256"]:
        raise ValueError("Both phases must use the same frozen chart")
    previous = {(row.market, row.day): row for row in before if row.side == 1}
    if set(previous) != {(row.market, row.day) for row in known}:
        raise ValueError("Close outcomes must be matched across phases")
    charts = load_chart(header)
    schedule = read_schedule(args.schedule, set(charts))
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    panels = header["panels"]
    presence, basis = panel_basis(panels)
    current = chart_tables(charts)
    opened = np.asarray([current[row.day][row.market][0] for row in known])
    for row in known:
        if row.side != 1 or row.panel != previous[row.market, row.day].panel:
            raise ValueError(f"Close outcome differs for {row.market}, {row.day}")
    multiplicity = np.asarray([[panel.count(str(digit)) for digit in range(10)] for panel in panels])
    suttas = np.asarray([sum(map(int, panel)) % 10 for panel in panels])
    context = make_context(known, charts, schedule, presence, pool)
    features = np.column_stack((context, multiplicity[opened], np.eye(10)[suttas[opened]],
                                np.eye(3)[presence[opened].sum(axis=1).astype(int) - 1]))
    available = np.ones(len(known), dtype=bool)
    if args.late_peers:
        extra, available = later_peer_features(known, current, schedule, pool, presence)
        features = np.column_stack((features, extra))
    elif args.named_peers:
        extra, available = named_peer_features(known, current, schedule, pool, presence)
        features = np.column_stack((features, extra))
    after_prior = np.stack([row.distribution for row in known])
    before_prior = np.stack([previous[row.market, row.day].distribution for row in known])
    days = np.asarray([row.day for row in known])
    target = np.asarray([row.panel for row in known])
    with threadpool_limits(limits=4):
        scores, fits, _ = fit_panels(features, basis, after_prior, target, days)
        results = {mode: evaluate(known, panels, after_prior, scores, mode, available)["close"]
                   for mode in ("present", "absent")}
        single = [replace(row, baseline={**row.baseline, "single": previous[row.market, row.day].baseline["single"]})
                  for row in known]
        results["single"] = evaluate(single, panels, before_prior, scores, "single", available)["close"]
        if args.market_routing:
            market_routes = {mode: stable_market_routes(rows, *candidate_picks(rows, panels, initial, scores, mode, available))
                             for mode, rows, initial in (("present", known, after_prior), ("absent", known, after_prior),
                                                         ("single", single, before_prior))}
        else:
            market_routes = None
    document = {"chartSha256": header["sha256"], "panels": len(known), "latePeers": args.late_peers,
                "namedPeers": args.named_peers,
                "eligiblePanels": int(available.sum()), "fitSchedule": fits, "results": results, "marketRoutes": market_routes}
    args.output.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
