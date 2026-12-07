"""Fit direct digit models on older matched charts and transfer them to V2."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from study import (
    MODES, Chart, Event, compare, dataset, load_chart, ordinal, read_ledgers, read_schedule,
)


FIT_BEFORE = "2025-10-01"
FIT_FROM = "2021-01-01"


def canonical_panel(panel: str) -> str:
    return "".join(sorted(panel, key=lambda digit: (digit == "0", digit)))


def extend_charts(path: Path, primary: dict[str, Chart], panel_order: list[str]) -> tuple[dict[str, Chart], dict]:
    payload = path.read_bytes()
    raw = json.loads(gzip.decompress(payload))["markets"]
    indices = {panel: index for index, panel in enumerate(panel_order)}
    audit = {"sha256": hashlib.sha256(payload).hexdigest(), "marketOverlap": {}, "ignoredMarkets": sorted(raw.keys() - primary.keys())}
    charts = {}
    for market, chart in primary.items():
        current = {int(day): tuple(map(int, panels)) for day, panels in zip(chart.days, chart.panels, strict=True)}
        archive = {}
        incomplete = 0
        for row in raw.get(market, ()):
            opened, closed = (row.get(field, "") for field in ("panOpen", "panClose"))
            if not all(isinstance(panel, str) and panel.isdecimal() for panel in (opened, closed)):
                incomplete += 1
                continue
            day = ordinal(row["resultDate"])
            opened, closed = map(canonical_panel, (opened, closed))
            if opened not in indices or closed not in indices:
                raise ValueError(f"{market}: illegal archived panels on {row['resultDate']}")
            pair = (indices[opened], indices[closed])
            if day in archive and pair != archive[day]:
                raise ValueError(f"{market}: conflicting historical records on {row['resultDate']}")
            archive[day] = pair
        common = current.keys() & archive.keys()
        agreement = sum(current[day] == archive[day] for day in common)
        earlier = {day: pair for day, pair in archive.items() if day < chart.days[0]}
        if earlier and not agreement:
            raise ValueError(f"Unable to corroborate the older {market} chart")
        audit["marketOverlap"][market] = {"agreed": agreement, "compared": len(common),
                                          "olderRows": len(earlier), "incompleteRows": incomplete}
        merged = np.array([(day, *panels) for day, panels in sorted((earlier | current).items())], dtype=np.int32)
        charts[market] = Chart(merged[:, 0], merged[:, 1:])
    return charts, audit


def training_events(charts: dict[str, Chart], panel_count: int, mode: str) -> list[Event]:
    neutral = np.full(panel_count, 1 / panel_count)
    start, end = ordinal(FIT_FROM), ordinal(FIT_BEFORE)
    pick = MODES[mode][0]
    baseline = {mode: pick[0] if mode == "single" else pick}
    events = []
    for market, chart in charts.items():
        for index, day in enumerate(chart.days):
            if not start <= day < end or index < 180:
                continue
            events.extend(Event(market, int(day), side, int(panel), baseline, neutral)
                          for side, panel in enumerate(chart.panels[index]))
    return events


def model_features(x: np.ndarray, events: list[Event], markets: tuple[str, ...]) -> np.ndarray:
    # The archive has no V2 forecasts. Learn chart features and blend with V2 only at prediction time.
    market_indicators = np.array([[event.market == name for name in markets] for event in events], dtype=np.float32)
    market_fields = np.repeat(market_indicators[:, None, :], x.shape[1], axis=1)
    pick_fields = np.broadcast_to(np.eye(x.shape[1], dtype=np.float32), (len(events), x.shape[1], x.shape[1]))
    return np.concatenate((x[:, :, 2:], market_fields, pick_fields), axis=2)


def transfer_scores(x_train: np.ndarray, y_train: np.ndarray, x_test: np.ndarray) -> dict[str, np.ndarray]:
    inputs = x_train.reshape(-1, x_train.shape[-1])
    targets = y_train.ravel()
    matrix = x_test.reshape(-1, x_test.shape[-1])
    scale = StandardScaler().fit(inputs)
    logistic = LogisticRegression(C=0.05, max_iter=250).fit(scale.transform(inputs), targets)
    boosted = HistGradientBoostingClassifier(max_iter=100, max_leaf_nodes=15, l2_regularization=80,
                                             min_samples_leaf=300, random_state=917).fit(inputs, targets)
    return {
        "long-history-logit": logistic.predict_proba(scale.transform(matrix))[:, 1].reshape(x_test.shape[:2]),
        "long-history-tree": boosted.predict_proba(matrix)[:, 1].reshape(x_test.shape[:2]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--schedule", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--mode", choices=tuple(MODES), default="single")
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    header, events = read_ledgers([args.ledger])
    mode, panels = args.mode, header["panels"]
    events = [event for event in events if event.day >= ordinal("2026-01-01")]
    charts, archive_audit = extend_charts(args.archive, load_chart(header), panels)
    timing = read_schedule(args.schedule, set(charts))
    markets = tuple(sorted(charts))
    train = training_events(charts, len(panels), mode)
    with threadpool_limits(limits=4):
        x_train, y_train, _ = dataset(train, panels, charts, timing, mode)
        x_test, y_test, baseline = dataset(events, panels, charts, timing, mode)
        scores = transfer_scores(model_features(x_train, train, markets), y_train, model_features(x_test, events, markets))
    production = x_test[:, :, 0]
    raw = production.argmax(axis=1)
    candidates = {}
    for model, trained_scores in scores.items():
        for weight in (0.1, 0.25, 0.5, 0.75, 1):
            selected = ((1 - weight) * production + weight * trained_scores).argmax(axis=1)
            candidates[f"{model}/{weight:g}"] = np.where(selected == raw, baseline, selected)
    output = {"mode": mode, "fitFrom": FIT_FROM, "fitBefore": FIT_BEFORE, "trainingEvents": len(train),
              "chartSha256": header["sha256"], "archive": archive_audit,
              "results": compare(events, y_test, baseline, candidates)}
    args.output.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"{mode}: {len(train)} training panels and {len(events)} matched V2 panels")


if __name__ == "__main__":
    main()
