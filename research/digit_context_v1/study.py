"""Walk-forward comparison of direct digit-outcome models with V2 picks."""

import argparse
import gzip
import hashlib
import json
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits


PAIRS = tuple((a, b) for a in range(10) for b in range(a + 1, 10))
MODES = {"absent": PAIRS, "present": PAIRS, "single": tuple((d,) for d in range(10))}
FIT_DATES = ("2026-01-01", "2026-04-01", "2026-05-01", "2026-07-01", "2026-09-01", "2026-10-01", "2026-11-27")
PERIODS = {
    "selection": ("2026-01-01", "2026-05-01"),
    "validation": ("2026-05-01", "2026-09-01"),
    "holdout": ("2026-09-01", "2026-11-27"),
    "recent": ("2026-11-27", "2026-12-08"),
}
FEATURES = (
    "v2_mass", "v2_relative", "local_30", "local_180", "local_500", "pooled_365", "weekday_730",
    "previous_open_overlap", "previous_close_overlap", "successor_of_similar_overlap", "draws_since_hit",
    "eligible_peer_overlap", "newest_peer_overlap", "peer_count", "side", "weekday", "pick_gap",
)


@dataclass(frozen=True)
class Event:
    market: str
    day: int
    side: int
    panel: int
    baseline: dict
    distribution: np.ndarray


@dataclass(frozen=True)
class Chart:
    days: np.ndarray
    panels: np.ndarray


def ordinal(iso: str) -> int:
    return date.fromisoformat(iso).toordinal()


def read_ledgers(paths: list[Path]) -> tuple[dict, list[Event]]:
    events = []
    headers = []
    keys = set()
    for path in paths:
        with path.open(encoding="utf-8-sig") as source:
            header = json.loads(next(source))
            headers.append(header)
            panel_indices = {panel: i for i, panel in enumerate(header["panels"])}
            for line in source:
                row = json.loads(line)
                key = (ordinal(row["date"]), row["market"], ("open", "close").index(row["side"]))
                probabilities = np.asarray(row["distribution"], dtype=np.float64)
                if key in keys or row["date"] < header["start"] or row["date"] > header["end"]:
                    raise ValueError(f"{path}: inconsistent event {key}")
                if probabilities.shape != (len(panel_indices),) or np.any(probabilities < 0) or not np.isclose(probabilities.sum(), 1):
                    raise ValueError(f"{path}: invalid panel distribution {key}")
                keys.add(key)
                events.append(Event(key[1], key[0], key[2], panel_indices[row["panel"]], row["baseline"], probabilities))
    base = headers[0]
    for header in headers:
        if header["sha256"] != base["sha256"] or header["panels"] != base["panels"]:
            raise ValueError("All ledgers must use the same chart and panel universe")
    return base, sorted(events, key=lambda event: (event.day, event.market, event.side))


def load_chart(header: dict) -> dict[str, Chart]:
    source = Path(header["source"])
    payload = source.read_bytes()
    if hashlib.sha256(payload).hexdigest() != header["sha256"]:
        raise ValueError(f"{source}: chart digest differs from the replay")
    rows = json.loads(gzip.decompress(payload))["charts"]
    indices = {panel: i for i, panel in enumerate(header["panels"])}
    charts = {}
    for market, draws in rows.items():
        complete = sorted((ordinal(iso), indices[opened], indices[closed]) for iso, opened, closed in draws if opened and closed)
        values = np.asarray(complete, dtype=np.int32)
        if len(np.unique(values[:, 0])) != len(values):
            raise ValueError(f"{market}: repeated dates in chart")
        charts[market] = Chart(values[:, 0], values[:, 1:])
    return charts


def read_schedule(path: Path, markets: set[str]) -> dict[str, tuple[int, int]]:
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    if missing := markets - raw.keys():
        raise ValueError(f"{path}: missing market timings {sorted(missing)}")
    return {name: (int(raw[name]["openMinutes"]), int(raw[name]["closeMinutes"])) for name in markets}


def pick_arrays(panels: list[str], mode: str) -> tuple[np.ndarray, np.ndarray]:
    membership = np.array([[int(str(digit) in panel) for digit in range(10)] for panel in panels], dtype=np.int8)
    choices = np.array([[int(digit in pick) for digit in range(10)] for pick in MODES[mode]], dtype=np.int8)
    overlap = membership @ choices.T
    wanted = 0 if mode == "absent" else len(MODES[mode][0])
    return overlap, overlap == wanted


def earlier_slots(market: str, timing: dict[str, tuple[int, int]]) -> list[tuple[str, int]]:
    cutoff = timing[market][0] - 45
    return [(name, side) for _, name, side in sorted(
        (minute, name, side) for name, slots in timing.items() for side, minute in enumerate(slots)
        if name != market and minute < cutoff
    )]


def chart_tables(charts: dict[str, Chart]) -> dict:
    days = sorted({int(day) for chart in charts.values() for day in chart.days})
    by_day = {name: dict(zip(chart.days, chart.panels, strict=True)) for name, chart in charts.items()}
    return {day: {name: rows[day] for name, rows in by_day.items() if day in rows} for day in days}


def event_features(
    event: Event, charts: dict[str, Chart], daily: dict, slots: list[tuple[str, int]],
    overlap: np.ndarray, hits: np.ndarray, gap: np.ndarray,
) -> np.ndarray:
    chart = charts[event.market]
    stop = chart.days.searchsorted(event.day)
    start = chart.days.searchsorted(event.day - 730)
    local_days = chart.days[start:stop]
    local = chart.panels[start:stop]
    if not len(local):
        raise ValueError(f"{event.market} lacks earlier draws on {date.fromordinal(event.day)}")
    own_results = hits[local[:, event.side]]
    own = own_results.mean(axis=0)
    weekday = own_results[local_days % 7 == event.day % 7]
    weekday_rate = (weekday.sum(axis=0) + 40 * own) / (len(weekday) + 40)
    peers = []
    for other in charts.values():
        left, right = other.days.searchsorted([event.day - 365, event.day])
        peers.append(other.panels[left:right, event.side])
    pooled = hits[np.concatenate(peers)].mean(axis=0)
    previous = overlap[local[:-1, event.side]]
    equal = previous == overlap[local[-1, event.side]]
    successor = ((own_results[1:] * equal).sum(axis=0) + 60 * own) / (equal.sum(axis=0) + 60)
    recent = own_results[-60:][::-1]
    drought = np.where(recent.any(axis=0), recent.argmax(axis=0), len(recent))
    earlier = [daily[event.day][name][side] for name, side in slots if name in daily[event.day]]
    peer_overlap = overlap[earlier].mean(axis=0) if earlier else np.zeros(len(gap))
    latest_peer = overlap[earlier[-1]] if earlier else np.zeros(len(gap))
    v2 = event.distribution @ hits
    return np.column_stack((
        v2, v2 - v2.mean(), own_results[-30:].mean(axis=0), own_results[-180:].mean(axis=0),
        own_results[-500:].mean(axis=0), pooled, weekday_rate, overlap[local[-1, 0]], overlap[local[-1, 1]],
        successor, np.log1p(drought), peer_overlap, latest_peer,
        np.full(len(gap), len(earlier)), np.full(len(gap), event.side), np.full(len(gap), event.day % 7), gap,
    )).astype(np.float32)


def dataset(
    events: list[Event], panels: list[str], charts: dict[str, Chart], timing: dict, mode: str,
    live_pool: set[str] | None = None,
) -> tuple:
    overlap, eligible = pick_arrays(panels, mode)
    picks = MODES[mode]
    index = {pick: i for i, pick in enumerate(picks)}
    gap = np.array([pick[-1] - pick[0] for pick in picks])
    daily = chart_tables(charts)
    slots = {market: [(name, side) for name, side in earlier_slots(market, timing)
                      if live_pool is None or name in live_pool] for market in timing}
    pools = {market: {name: chart for name, chart in charts.items()
                      if live_pool is None or name in live_pool or name == market} for market in charts}
    features, targets, baseline = [], [], []
    verified = set()
    for event in events:
        if daily[event.day][event.market][event.side] != event.panel:
            raise ValueError(f"Chart differs from replay at {event.market} {date.fromordinal(event.day)}")
        values = event_features(event, pools[event.market], daily, slots[event.market], overlap, eligible, gap)
        if event.market not in verified:
            # Changing same-day panels outside the permitted time slots cannot change any feature.
            today = daily[event.day]
            allowed = set(slots[event.market])
            daily[event.day] = {name: [panel if (name, side) in allowed else (int(panel) + 1) % len(panels)
                                       for side, panel in enumerate(pair)] for name, pair in today.items()}
            perturbed = event_features(event, pools[event.market], daily, slots[event.market], overlap, eligible, gap)
            np.testing.assert_array_equal(values, perturbed)
            daily[event.day] = today
            verified.add(event.market)
        features.append(values)
        targets.append(eligible[event.panel])
        choice = event.baseline[mode]
        baseline.append(index[(choice,) if isinstance(choice, int) else tuple(sorted(choice))])
    return np.stack(features), np.stack(targets), np.asarray(baseline)


def forecasts(x: np.ndarray, labels: np.ndarray, baseline: np.ndarray, days: np.ndarray) -> dict[str, np.ndarray]:
    models = {
        "logistic": lambda: LogisticRegression(C=0.1, max_iter=250),
        "boosted-7": lambda: HistGradientBoostingClassifier(max_iter=55, max_leaf_nodes=7, l2_regularization=40,
                                                             min_samples_leaf=180, random_state=617),
        "boosted-15": lambda: HistGradientBoostingClassifier(max_iter=60, max_leaf_nodes=15, l2_regularization=60,
                                                              min_samples_leaf=250, random_state=617),
    }
    scores = {name: np.full(labels.shape, np.nan) for name in models}
    dates = [ordinal(value) for value in FIT_DATES] + [int(days.max()) + 1]
    for start, end in zip(dates[:-1], dates[1:], strict=True):
        train, test = days < start, (days >= start) & (days < end)
        if not test.any():
            continue
        if train.sum() < 400:
            raise ValueError(f"No training history for {date.fromordinal(start)}")
        for name, factory in models.items():
            matrix = x[train].reshape(-1, len(FEATURES))
            train_target = labels[train].ravel()
            mean, scale = matrix.mean(axis=0), np.maximum(matrix.std(axis=0), 1e-5)
            estimator = factory()
            estimator.fit((matrix - mean) / scale, train_target)
            test_matrix = x[test].reshape(-1, len(FEATURES))
            scores[name][test] = estimator.predict_proba((test_matrix - mean) / scale)[:, 1].reshape(-1, labels.shape[1])
    production = x[:, :, 0]
    raw = production.argmax(axis=1)
    out = {}
    for name, estimated in scores.items():
        for weight in (0.1, 0.25, 0.5, 1.0):
            blended = (1 - weight) * production + weight * estimated
            picks = blended.argmax(axis=1)
            out[f"{name}/{weight:g}"] = np.where((picks == raw) | (days < dates[0]), baseline, picks)
    return out


def paired_summary(days: np.ndarray, baseline: np.ndarray, challenger: np.ndarray) -> dict:
    delta = challenger.astype(np.int8) - baseline
    weeks = (days - 1) // 7
    _, groups = np.unique(weeks, return_inverse=True)
    block_deltas = np.bincount(groups, weights=delta)
    block_counts = np.bincount(groups)
    rng = np.random.default_rng(8122026)
    samples = rng.integers(0, len(block_counts), size=(10000, len(block_counts)))
    intervals = np.quantile(block_deltas[samples].sum(axis=1) / block_counts[samples].sum(axis=1), [0.025, 0.975])
    return {"events": len(baseline), "baselineHits": int(baseline.sum()), "challengerHits": int(challenger.sum()),
            "wins": int((delta > 0).sum()), "losses": int((delta < 0).sum()), "interval": intervals.tolist()}


def compare(events: list[Event], labels: np.ndarray, baseline: np.ndarray, candidates: dict) -> dict:
    days = np.array([event.day for event in events])
    sides = np.array([event.side for event in events])
    windows = {name: (days >= ordinal(start)) & (days < ordinal(end)) for name, (start, end) in PERIODS.items()}
    rolling = {length: days >= days.max() - length + 1 for length in (7, 30, 90, 180)}
    if any(not mask.any() for mask in windows.values()):
        raise ValueError("Replay must cover all four comparison periods")
    base_hits = labels[np.arange(len(events)), baseline]
    hits = {name: labels[np.arange(len(events)), picks] for name, picks in candidates.items()}
    selected = {}
    for name, scope in {"combined": np.ones(len(events), dtype=bool), "open": sides == 0, "close": sides == 1}.items():
        if not scope.any():
            continue
        development = scope & windows["selection"]
        deltas = {key: int(outcome[development].sum()) - int(base_hits[development].sum()) for key, outcome in hits.items()}
        best = max(deltas, key=deltas.get)
        latest = {length: paired_summary(days[scope & mask], base_hits[scope & mask], hits[best][scope & mask])
                  for length, mask in rolling.items()}
        selected[name] = {"candidate": best, "selectionDeltas": deltas, "periods": {
            period: paired_summary(days[scope & mask], base_hits[scope & mask], hits[best][scope & mask])
            for period, mask in windows.items()
        }, "rolling": latest, "rollingNonRegression": all(row["challengerHits"] >= row["baselineHits"] for row in latest.values())}
    return selected


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--mode", choices=tuple(MODES), action="append")
    parser.add_argument("ledgers", nargs="+", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers(args.ledgers)
    charts = load_chart(header)
    timing = read_schedule(args.schedule, set(charts))
    days = np.array([event.day for event in events])
    results = {"source": header["source"], "sha256": header["sha256"], "fitDates": FIT_DATES,
               "periods": PERIODS, "features": FEATURES, "schedule": timing, "results": {}}
    for mode in args.mode or MODES:
        with threadpool_limits(limits=4):
            x, labels, baseline = dataset(events, header["panels"], charts, timing, mode)
            candidates = forecasts(x, labels, baseline, days)
            results["results"][mode] = compare(events, labels, baseline, candidates)
        args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
        print(f"{mode}: {len(events)} matched panel outcomes", flush=True)


if __name__ == "__main__":
    main()
