"""Test old chart evidence as a fixed prior for current V2 Sutta forecasts."""

import argparse
import csv
import gzip
import json
import runpy
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import minimize


CONTEXT = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-context.py")))
STUDY = CONTEXT["STUDY"]


def panel_ok(panel: str) -> bool:
    return (len(panel) == 3 and panel.isascii() and panel.isdigit()
            and list(panel) == sorted(panel, key=lambda digit: int(digit) or 10))


def digit(panel: str) -> int:
    return sum(map(int, panel)) % 10


def verified_archive(payload: dict, chart: Path) -> tuple[dict, dict]:
    with gzip.open(chart, "rt", newline="", encoding="utf-8") as source:
        reference = {(r["market"], r["date"]): (r["open"], r["close"]) for r in csv.DictReader(source)}
    accepted, audit = {}, {}
    for market, rows in sorted(payload["markets"].items()):
        valid = {}
        for row in rows:
            opened, closed = str(row.get("panOpen", "")), str(row.get("panClose", ""))
            if not panel_ok(opened) or not panel_ok(closed):
                continue
            if str(row.get("bracket", "")).zfill(2) != f"{digit(opened)}{digit(closed)}":
                continue
            day = date.fromisoformat(row["resultDate"]).isoformat()
            if valid.setdefault(day, (opened, closed)) != (opened, closed):
                raise ValueError(f"{market} {day} has conflicting complete rows.")
        overlap = {day: panels for day, panels in valid.items() if (market, day) in reference}
        if len(overlap) < 20 or any(panels != reference[market, day] for day, panels in overlap.items()):
            raise ValueError(f"{market} archive failed full-panel identity verification.")
        accepted[market] = np.array([(date.fromisoformat(day).toordinal(), *map(digit, panels))
                                     for day, panels in sorted(valid.items())])
        audit[market] = {"legal_draws": len(valid), "overlap_matches": len(overlap),
                         "first": min(valid), "last": max(valid)}
    return accepted, audit


def fit_transfer(archive: dict, channel: int) -> tuple[np.ndarray, int]:
    pooled = np.concatenate(list(archive.values()))
    transitions = STUDY["pooled_transitions"](archive)
    observations = [(market, day, opened, closed) for market, history in archive.items()
                    for day, opened, closed in history[180:] if date.fromordinal(day).year <= 2025]
    matrix = np.stack([
        CONTEXT["choice_features"]({"market": market, "date": date.fromordinal(day).isoformat(),
                                    "actual": [opened, closed]},
                                   channel, archive, pooled, transitions, include_ranks=False)
        for market, day, opened, closed in observations
    ])
    labels = np.array([opened if channel == 0 else closed for _, _, opened, closed in observations])
    anchor = np.zeros(matrix.shape[:2])
    fit = minimize(CONTEXT["loss"], np.zeros(matrix.shape[2]),
                   args=(matrix, labels, anchor, 0.025), jac=True, method="L-BFGS-B")
    if not fit.success:
        raise RuntimeError(f"Transfer fit failed: {fit.message}")
    return fit.x, len(labels)


def study(archive: dict, recent: dict, rows: list[dict]) -> dict:
    if not rows or len({(row["market"], row["date"]) for row in rows}) != len(rows):
        raise ValueError("Expected one replay row per market and date")
    if any(not row["date"].startswith("2026-") for row in rows):
        raise ValueError("The transfer evaluation requires a 2026 target date.")
    pooled = np.concatenate(list(recent.values()))
    transitions = STUDY["pooled_transitions"](recent)
    results = {}
    training = {}
    for channel, name in enumerate(CONTEXT["CHANNELS"]):
        weights, training[name] = fit_transfer(archive, channel)
        features = np.stack([CONTEXT["choice_features"](row, channel, recent, pooled, transitions, include_ranks=False)
                             for row in rows])
        logits = np.einsum("ndf,f->nd", features, weights)
        baseline = np.stack([STUDY["ranked_scores"](row["v2"][channel]) for row in rows])
        labels = np.array([row["actual"][0 if channel == 0 else 1] for row in rows])
        rankings = {"archive_only": logits}
        for weight in (0.25, 0.50, 0.75):
            rankings[f"archive_rank_blend_{weight}"] = np.stack(
                [STUDY["rank_blend"](base, candidate, weight) for base, candidate in zip(baseline, logits)])
        results[name] = {label: CONTEXT["compare"](rows, labels, estimates, channel)
                         for label, estimates in rankings.items()}
    return {"fit_rows": training,
            "selection": {ch: STUDY["select_candidate"](models) for ch, models in results.items()},
            "scores": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("chart", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    opener = gzip.open if args.archive.suffix == ".gz" else open
    with opener(args.archive, "rt", encoding="utf-8") as source:
        archive, audit = verified_archive(json.load(source), args.chart)
    rows = []
    for path in args.replays:
        with path.open(encoding="utf-8-sig") as source:
            rows.extend(json.loads(line) for line in source if line.strip())
    result = study(archive, STUDY["read_charts"](args.chart), rows)
    print(json.dumps({"archive_audit": audit, **result}, indent=2))


if __name__ == "__main__":
    main()
