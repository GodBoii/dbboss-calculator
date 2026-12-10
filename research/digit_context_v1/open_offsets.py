"""Test whether frozen digit offsets from the previous draw transfer to V2 Open."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from close_frozen_prior import fit_offsets
from close_group_calibration import pooled_present
from study import MODES, Chart, Event, compare, load_chart, ordinal, pick_arrays, read_ledgers
from transfer import FIT_BEFORE, FIT_FROM, extend_charts


def panel_probabilities(
    events: list[Event], charts: dict[str, Chart], panels: list[str], raw: np.ndarray,
) -> dict[str, np.ndarray]:
    _, membership = pick_arrays(panels, "single")
    presence = membership / membership.sum(axis=1, keepdims=True)
    previous = []
    for event in events:
        chart = charts[event.market]
        index = int(chart.days.searchsorted(event.day))
        if not 0 < index < len(chart.days) or chart.days[index] != event.day or chart.panels[index, 0] != event.panel:
            raise ValueError(f"Missing matched Open result for {event.market}/{event.day}")
        previous.append(chart.panels[index - 1])
    previous = np.stack(previous)
    policies = {}
    for reference_side, name in enumerate(("previous-open", "previous-close")):
        pooled, local = fit_offsets(charts, presence, False, side=0, reference_side=reference_side)
        reference = presence[previous[:, reference_side]]
        rotated = np.stack([np.roll(reference, shift, axis=1) for shift in range(10)], axis=1)
        for scope in ("pooled", "local"):
            lift = np.stack([local[row.market] if scope == "local" else pooled for row in events])
            adjustment = np.einsum("ns,nsd->nd", np.log(lift), rotated) @ presence.T
            for strength in (0.5, 1, 2):
                tilted = raw * np.exp(strength * adjustment)
                policies[f"{name}/{scope}/tilt-{strength:g}"] = tilted / tilted.sum(axis=1, keepdims=True)
    return policies


def fixture_index(path: Path) -> dict:
    rows = json.loads(path.read_text(encoding="utf-8"))
    keyed = {(row["market"], ordinal(row["date"])): row for row in rows}
    if len(keyed) != len(rows):
        raise ValueError(f"Duplicate fixtures in {path}")
    return keyed


def evaluate(
    events: list[Event], panels: list[str], charts: dict[str, Chart], pool: set[str],
    reference: np.ndarray, policies: dict[str, np.ndarray], fixtures: dict,
) -> dict:
    results = {}
    row_indices = np.arange(len(events))
    actual_panels = [event.panel for event in events]
    for mode, choices in MODES.items():
        _, membership = pick_arrays(panels, mode)
        index = {pick: i for i, pick in enumerate(choices)}
        baseline = (pooled_present(events, charts, pool, membership, side=0) if mode == "present" else
                    np.asarray([index[(row.baseline[mode],) if mode == "single" else tuple(sorted(row.baseline[mode]))]
                                for row in events]))
        raw_leader = (reference @ membership).argmax(axis=1)
        proposed = {name: (probabilities @ membership).argmax(axis=1) for name, probabilities in policies.items()}
        candidates = {name: np.where(pick == raw_leader, baseline, pick) for name, pick in proposed.items()}
        targets = membership[actual_panels]
        result = compare(events, targets, baseline, candidates)["open"]
        matched = np.asarray([(row.market, row.day) in fixtures[mode] for row in events])
        if matched.sum() != 130:
            raise ValueError(f"Expected the entire 130-panel late replay fixture for {mode}")
        late = row_indices[matched]
        if mode == "present":
            late_baseline = baseline[late]
        else:
            late_baseline = []
            for i in late:
                row = events[i]
                fixture = fixtures[mode][row.market, row.day]
                original = fixture["baseline"]
                control = (original,) if mode == "single" else tuple(sorted(original))
                if baseline[i] != index[control]:
                    raise ValueError(f"Fixture baseline differs at {row.market}/{date.fromordinal(row.day)} ({mode})")
                newer = fixture["expected"]
                late_baseline.append(index[(newer,) if mode == "single" else tuple(sorted(newer))])
            late_baseline = np.asarray(late_baseline)
        name = result["candidate"]
        selected = proposed[name][late]
        challenger = np.where(selected == raw_leader[late], late_baseline, selected)
        old = targets[late, late_baseline]
        new = targets[late, challenger]
        result["lateReplayVsReleasedFits"] = {"panels": len(late), "baselineHits": int(old.sum()),
                                             "challengerHits": int(new.sum()),
                                             "changed": int((late_baseline != challenger).sum()),
                                             "wins": int((new & ~old).sum()), "losses": int((old & ~new).sum())}
        results[mode] = result
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--single-fixtures", required=True, type=Path)
    parser.add_argument("--absence-fixtures", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    header, rows = read_ledgers([args.ledger])
    events = [row for row in rows if row.side == 0]
    if not events or header.get("closeAfterOpen") or min(row.day for row in events) < ordinal(FIT_BEFORE):
        raise ValueError("Expected Open replay outcomes after the fit cutoff")
    panels = header["panels"]
    charts, audit = extend_charts(args.archive, load_chart(header), panels)
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    fixtures = {"single": fixture_index(args.single_fixtures), "absent": fixture_index(args.absence_fixtures),
                "present": {(row.market, row.day): None for row in events if row.day >= ordinal("2026-11-27")}}
    with threadpool_limits(limits=4):
        raw = np.stack([row.distribution for row in events])
        candidates = panel_probabilities(events, charts, panels, raw)
        results = evaluate(events, panels, charts, pool, raw, candidates, fixtures)
    output = {"chartSha256": header["sha256"], "fitFrom": FIT_FROM, "fitBefore": FIT_BEFORE,
              "panels": len(events), "variantsPerMode": len(candidates), "archive": audit, "results": results}
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
