"""Long-history digit models and a chronologically frozen V2 comparison."""
from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from one_digit_study import date_number, read_inputs, standardize, values, weekday

WINDOWS = (10, 45, 180, 500)
PERIODS = (
    ("selection", "2025-07-01", "2026-01-01"),
    ("early check", "2026-01-01", "2026-07-03"),
    ("recent check", "2026-07-03", "2026-12-01"),
)


def draw_features(days: np.ndarray, present: np.ndarray, end: int, target: int, side: int) -> np.ndarray:
    indices = days[:end]
    own = present[:end, side]
    other = present[:end, 1 - side]
    assert len(indices) >= 180 and indices[-1] < target
    last = own[-1]
    past = own[-500:]
    base = (past.sum(axis=0) + 35 * .27) / (len(past) + 35)
    seen = past[::-1].astype(bool)
    gaps = np.where(seen.any(axis=0), seen.argmax(axis=0), len(past))
    result = [base, last, other[-1], own[-2], other[-2], np.log1p(gaps)]
    for window in WINDOWS:
        recent = own[-window:]
        opposite = other[-window:]
        wdays = indices[-window:]
        rate = (recent.sum(axis=0) + 20 * base) / (len(recent) + 20)
        week = recent[weekday(wdays) == weekday(target)]
        match = recent[:-1] == last
        match_other = opposite[:-1] == other[-1]
        last_size = np.sum(last)
        same_kind = np.sum(recent[:-1], axis=1) == last_size
        result.extend([
            rate, (opposite.sum(axis=0) + 20 * base) / (len(opposite) + 20),
            (week.sum(axis=0) + 18 * rate) / (len(week) + 18),
            ((recent[1:] * match).sum(axis=0) + 20 * rate) / (match.sum(axis=0) + 20),
            ((recent[1:] * match_other).sum(axis=0) + 20 * rate) / (match_other.sum(axis=0) + 20),
            (recent[1:][same_kind].sum(axis=0) + 20 * rate) / (same_kind.sum() + 20),
        ])
    return np.stack(result, axis=1)


def matrices(events: list, history: dict) -> tuple:
    charts = {}
    for market, observations in history.items():
        days, op, cl = zip(*observations, strict=True)
        day = np.array(days)
        assert np.all(np.diff(day) > 0)
        observed = np.stack([[values(panel) for panel in side] for side in (op, cl)], axis=1).astype(np.float32)
        charts[market] = (day, observed)

    # Pooled priors use only strictly earlier calendar days, including across markets.
    markets = sorted(charts)
    earliest = min(days[0] for days, _ in charts.values())
    latest = max(days[-1] for days, _ in charts.values())
    daily = np.zeros((latest - earliest + 1, 2, 10), dtype=np.float64)
    sizes = np.zeros(len(daily), dtype=np.float64)
    for days, used in charts.values():
        daily[days - earliest] += used
        sizes[days - earliest] += 1
    counts = np.concatenate([np.zeros((1, 2, 10)), daily.cumsum(axis=0)])
    totals = np.concatenate([[0], sizes.cumsum()])
    market_id = np.eye(len(markets))
    digit_id = np.eye(10)
    week_id = np.eye(7)

    def row(market: str, target: int, side: int) -> np.ndarray:
        days, observed = charts[market]
        end = int(np.searchsorted(days, target))
        local = draw_features(days, observed, end, target, side)
        idx = target - earliest
        pooled = []
        for window in (30, 120, 365):
            past = max(0, idx - window)
            pooled.append((counts[idx, side] - counts[past, side] + 10 * .27) / (totals[idx] - totals[past] + 10))
        context = np.concatenate([[side], market_id[markets.index(market)], week_id[weekday(target)]])
        return np.column_stack([local, *pooled, digit_id, np.tile(context, (10, 1))]).astype(np.float32)

    train_days, train_x, train_y = [], [], []
    for market, (days, observed) in charts.items():
        for pos in range(180, len(days)):
            target = int(days[pos])
            if target < date_number("2018-01-01") or weekday(target) > 3:
                continue
            for side in (0, 1):
                train_days.append(target)
                train_x.append(row(market, target, side))
                train_y.append(observed[pos, side])
    event_x = np.stack([row(market, date_number(iso), int(side == "close")) for iso, market, side, _, _ in events])
    return np.array(train_days), np.stack(train_x), np.stack(train_y), event_x


def candidates(train_days: np.ndarray, train_x: np.ndarray, train_y: np.ndarray,
               target: np.ndarray, x: np.ndarray) -> dict:
    # Models are refit every quarter, with quarter-start labels held back.
    scores = {"local-500": x[:, :, 0], "pool-365": x[:, :, 32]}
    assert x.shape[-1] > 32
    for name in ("long logistic", "rolling logistic", "shallow boosting", "digit prior logistic"):
        scores[name] = np.empty(x.shape[:2])
    starts = ("2025-07-01", "2025-10-01", "2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01", "2027-01-01")
    for start, stop in zip(starts[:-1], starts[1:], strict=True):
        cutoff = date_number(start)
        test = (target >= cutoff) & (target < date_number(stop))
        for name, years in (("long logistic", 8), ("rolling logistic", 2), ("shallow boosting", 4), ("digit prior logistic", 8)):
            train = (train_days < cutoff) & (train_days >= cutoff - 365 * years)
            assert not np.any(train_days[train] >= cutoff)
            columns = [0, 30, 31, 32, *range(33, x.shape[-1])] if name == "digit prior logistic" else list(range(x.shape[-1]))
            xx = train_x[train][:, :, columns].reshape(-1, len(columns))
            yy = train_y[train].ravel()
            if name == "shallow boosting":
                model = HistGradientBoostingClassifier(max_leaf_nodes=7, max_iter=65, learning_rate=.06,
                                                        min_samples_leaf=300, l2_regularization=10, random_state=888)
            else:
                model = make_pipeline(StandardScaler(), LogisticRegression(C=.01, max_iter=200))
            model.fit(xx, yy)
            scores[name][test] = model.predict_proba(x[test][:, :, columns].reshape(-1, len(columns)))[:, 1].reshape(-1, 10)
        print(f"Completed quarter beginning {start}", flush=True)
    assert all(np.all(np.isfinite(score)) and np.all((score > 0) & (score < 1)) for score in scores.values())
    return scores


def paired(hits: np.ndarray, base: np.ndarray, mask: np.ndarray, dates: np.ndarray) -> dict:
    sample = dates[mask].astype("datetime64[D]").astype(int)
    _, week = np.unique((sample + 3) // 7, return_inverse=True)
    gains = np.bincount(week, weights=(hits - base)[mask])
    sizes = np.bincount(week)
    rng = np.random.default_rng(412021)
    resampled = rng.integers(len(sizes), size=(16000, len(sizes)))
    boot = 100 * gains[resampled].sum(axis=1) / sizes[resampled].sum(axis=1)
    return {
        "n": int(mask.sum()), "hits": int(hits[mask].sum()), "baseline": int(base[mask].sum()),
        "delta_pp": float((hits - base)[mask].mean() * 100),
        "weekly_CI95": np.quantile(boot, [.025, .975]).tolist(),
    }


def evaluate(events: list, history: dict, output: Path) -> None:
    dates = np.array([event[0] for event in events])
    target = np.array([date_number(iso) for iso in dates])
    is_open = np.array([event[2] == "open" for event in events])
    actual = np.stack([values(event[3]) for event in events])
    base = np.array([event[4] for event in events])
    train_days, train_x, train_y, x = matrices(events, history)
    print(f"{len(train_days):,} historical panel training examples; {len(events):,} matched V2 forecasts", flush=True)
    raw_scores = candidates(train_days, train_x, train_y, target, x)
    base_z = standardize(base)
    ix = np.arange(len(events))
    hits = {"V2": actual[ix, base.argmax(axis=1)]}
    for model, score in raw_scores.items():
        for mix in (.1, .25, .5, .75, 1):
            blended = (1 - mix) * base_z + mix * standardize(score)
            hits[f"{model} weight {mix:g}"] = actual[ix, blended.argmax(axis=1)]
    pre = (dates < "2026-01-01")
    first = pre & (dates < "2025-10-01")
    second = pre & ~first
    def order(h: np.ndarray, side: np.ndarray) -> tuple:
        delta = h - hits["V2"]
        gains = [delta[fold & side].sum() for fold in (first, second)]
        return min(gains), sum(gains)
    selected = max(hits, key=lambda name: order(hits[name], np.ones(len(events), dtype=bool)))
    routed = {}
    for name, side in (("open", is_open), ("close", ~is_open)):
        routed[name] = max(hits, key=lambda rule: order(hits[rule], side))
    route_hits = np.where(is_open, hits[routed["open"]], hits[routed["close"]])
    result = {
        "forecasts": len(events), "train_rows": len(train_days), "candidate_count": len(hits) - 1,
        "selected": selected, "side_routes": routed,
        "metrics": {},
    }
    masks = {name: (dates >= start) & (dates < end) for name, start, end in PERIODS}
    masks["november"] = dates >= "2026-11-01"
    masks["all checks"] = ~pre
    for name, h in [*hits.items(), ("side routes", route_hits)]:
        result["metrics"][name] = {period: paired(h, hits["V2"], mask, dates) for period, mask in masks.items()}
        result["metrics"][name]["all checks open"] = paired(h, hits["V2"], ~pre & is_open, dates)
        result["metrics"][name]["all checks close"] = paired(h, hits["V2"], ~pre & ~is_open, dates)
    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**result, "metrics": {key: result["metrics"][key] for key in dict.fromkeys(["V2", selected, "side routes"])}}, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("marginals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    events, history, _ = read_inputs(args.source, args.marginals)
    evaluate(events, history, args.output)


if __name__ == "__main__":
    main()
