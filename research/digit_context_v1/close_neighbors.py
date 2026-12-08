"""Test whether similar confirmed Opens improve the V2 Close digit forecasts."""

import argparse
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from study import MODES, Chart, Event, compare, load_chart, pick_arrays, read_ledgers


def kernels(panels: list[str]) -> dict[str, np.ndarray]:
    counts = np.asarray([[panel.count(str(digit)) for digit in range(10)] for panel in panels])
    digits = (counts > 0).astype(np.int8)
    common = digits @ digits.T
    kind = digits.sum(axis=1)
    sutta = np.asarray([sum(map(int, panel)) % 10 for panel in panels])
    same_kind = kind[:, None] == kind
    same_sutta = sutta[:, None] == sutta
    shared_count = np.minimum(counts[:, None, :], counts[None, :, :]).sum(axis=2)
    return {
        "same-kind-sutta": np.where(same_kind, 2., 1.) * np.where(same_sutta, 4., 1.),
        "shared-digits": 3. ** common,
        "shared-with-repeat": 3. ** shared_count,
        "shared-and-sutta": (2. ** common) * np.where(same_sutta, 3., 1.),
    }


def panel_neighbors(
    events: list[Event], charts: dict[str, Chart], pool: set[str], panels: list[str],
) -> dict[str, np.ndarray]:
    maps = kernels(panels)
    policies = {f"{name}/{window}d/{scope}": np.zeros((len(events), len(panels)))
                for name in maps for window in (365, 730) for scope in ("market", "pool")}
    for index, event in enumerate(events):
        local = charts[event.market]
        stop = local.days.searchsorted(event.day)
        if local.days[stop] != event.day or local.panels[stop, 1] != event.panel:
            raise ValueError(f"Chart and Close ledger disagree for {event.market}/{event.day}")
        reference = local.panels[stop, 0]
        for window in (365, 730):
            histories = {}
            for name in sorted(pool | {event.market}):
                chart = charts[name]
                start, end = chart.days.searchsorted([event.day - window, event.day])
                histories[name] = chart.panels[start:end]
            own = histories[event.market]
            prior = np.bincount(own[:, 1], minlength=len(panels)) / len(own)
            for scope, rows in (("market", own), ("pool", np.concatenate(list(histories.values())))):
                first, second = rows.T
                for name, kernel in maps.items():
                    weights = kernel[reference, first]
                    weights = weights / weights.mean()
                    total = np.bincount(second, weights=weights, minlength=len(panels))
                    policies[f"{name}/{window}d/{scope}"][index] = (total + 120 * prior) / (len(first) + 120)
    return policies


def compare_modes(
    rows: list[Event], previous: dict[tuple[str, int], Event], panels: list[str], policies: dict[str, np.ndarray],
) -> dict:
    results = {}
    old_before = np.stack([previous[row.market, row.day].distribution for row in rows])
    old_after = np.stack([row.distribution for row in rows])
    for mode, options in MODES.items():
        _, eligible = pick_arrays(panels, mode)
        choice_index = {key: i for i, key in enumerate(options)}
        base = np.asarray([choice_index[(previous[row.market, row.day].baseline[mode],) if mode == "single"
                                        else tuple(sorted(row.baseline[mode]))] for row in rows])
        distribution = old_before if mode == "single" else old_after
        raw = distribution @ eligible
        raw_choice = raw.argmax(axis=1)
        choices = {}
        for name, scores in policies.items():
            corrected = scores @ eligible
            for weight in (0.25, 0.5, 1):
                choice = ((1 - weight) * raw + weight * corrected).argmax(axis=1)
                choices[f"{name}/{weight:g}"] = np.where(choice == raw_choice, base, choice)
        results[mode] = compare(rows, eligible[[row.panel for row in rows]], base, choices)["close"]
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("known", nargs="+", type=Path)
    args = parser.parse_args()
    header, after = read_ledgers(args.known)
    before_header, before = read_ledgers([args.before])
    previous = {(row.market, row.day): row for row in before if row.side == 1}
    if (header["sha256"] != before_header["sha256"] or not header.get("closeAfterOpen")
            or set(previous) != {(row.market, row.day) for row in after}):
        raise ValueError("Expected matching Close ledgers drawn from the same frozen chart")
    if any(row.side != 1 or row.panel != previous[row.market, row.day].panel for row in after):
        raise ValueError("Close results disagree across the two phases")
    charts = load_chart(header)
    pool = set(json.loads(args.pool.read_text(encoding="utf-8-sig")))
    with threadpool_limits(limits=4):
        policies = panel_neighbors(after, charts, pool, header["panels"])
        results = compare_modes(after, previous, header["panels"], policies)
    args.output.write_text(json.dumps({"chartSha256": header["sha256"], "panels": len(after),
                                      "rulesPerMode": 3 * len(policies), "results": results}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
