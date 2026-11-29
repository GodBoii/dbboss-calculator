"""Walk-forward, one-digit research using frozen V2 marginals and chart outcomes."""
from __future__ import annotations

import argparse
import csv
import gzip
import itertools
import json
from collections import defaultdict
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

WINDOWS = (5, 10, 20, 40, 80, 160, 320)
WEIGHTS = (-1.0, -.5, -.25, .25, .5, 1.0)
FEATURES = (
    "local", "other_side", "pooled", "pooled_market_equal", "local_weekday",
    "pool_weekday", "local_weekday_shrunk", "pool_weekday_shrunk", "trend", "pool_trend",
    "gap", "gap_vs_rate", "lag1", "recent_decay", "local_recency", "repeat_transition",
    "panel_kind_transition", "last_sutta_transition", "last_panel_overlap", "local_minus_pool",
    "cross_side_gap", "cross_side_transition", "pooled_transition", "month_phase",
)


def values(panel: str) -> np.ndarray:
    if len(panel) != 3 or not panel.isascii() or not panel.isdigit():
        raise ValueError(f"Invalid panel {panel!r}")
    return np.array([str(digit) in panel for digit in range(10)], dtype=float)


def date_number(iso: str) -> int:
    return int(np.datetime64(iso, "D").astype(int))


def weekday(days: np.ndarray | int) -> np.ndarray | int:
    return (days + 3) % 7


def read_inputs(source: Path, marginals: Path) -> tuple[list, dict, tuple]:
    markets = defaultdict(list)
    with gzip.open(source, "rt", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            markets[row["market"]].append((date_number(row["date"]), row["open"], row["close"]))
    history = {
        market: sorted(draws) for market, draws in markets.items()
        if market != "Supreme Night"
    }
    with gzip.open(marginals, "rt", encoding="utf-8") as handle:
        rows = sorted((json.loads(line) for line in handle), key=lambda row: (row["iso"], row["market"]))
    if len({(row["iso"], row["market"]) for row in rows}) != len(rows):
        raise ValueError("Duplicate target in V2 marginal exports")
    events = [
        (row["iso"], row["market"], side, row["outputs"][side]["actual"], row["outputs"][side]["marginal"])
        for row in rows for side in ("open", "close")
    ]
    months = tuple(sum(row["iso"][5:7] == month for row in rows) for month in ("07", "08", "09", "10", "11"))
    return events, history, months


def smooth(draws: np.ndarray, prior: np.ndarray, strength: float = 5) -> np.ndarray:
    return (draws.sum(axis=0) + strength * prior) / (len(draws) + strength)


def conditional(series: np.ndarray, condition: np.ndarray, prior: np.ndarray, strength: int = 10) -> np.ndarray:
    return smooth(series[condition], prior, strength)


def transitions(series: np.ndarray, previous: np.ndarray, prior: np.ndarray) -> np.ndarray:
    mask = series[:-1] == previous
    return ((series[1:] * mask).sum(axis=0) + 10 * prior) / (mask.sum(axis=0) + 10)


def gap(series: np.ndarray) -> np.ndarray:
    seen = series[::-1].astype(bool)
    return np.where(seen.any(axis=0), seen.argmax(axis=0), len(series))


def features(events: list, history: dict) -> np.ndarray:
    charts = {}
    for market, rows in history.items():
        day, op, cl = zip(*rows, strict=True)
        obs = np.stack([[values(panel) for panel in side] for side in (op, cl)], axis=1)
        sums = np.stack([[sum(map(int, panel)) % 10 for panel in side] for side in (op, cl)], axis=1)
        assert len(set(day)) == len(day)
        charts[market] = (np.array(day), obs, sums)
    result = np.empty((len(events), len(WINDOWS), len(FEATURES), 10), dtype=np.float32)
    for i, (iso, market, side, _, _) in enumerate(events):
        target = date_number(iso)
        side_index = 0 if side == "open" else 1
        snapshots = {}
        for name, (days, obs, sums) in charts.items():
            end = np.searchsorted(days, target)
            start = np.searchsorted(days, target - 850)
            snapshots[name] = (days[start:end], obs[start:end], sums[start:end])
        days, obs, sums = snapshots[market]
        if len(days) < max(WINDOWS):
            raise ValueError(f"Too few historical draws for {market} {iso}")
        local = obs[:, side_index]
        other = obs[:, 1 - side_index]
        pooled = [(ds[-max(WINDOWS):], xs[-max(WINDOWS):, side_index]) for ds, xs, _ in snapshots.values() if len(ds)]
        long = smooth(local[-320:], np.full(10, .27))
        own_gap, other_gap = gap(local), gap(other)
        day = weekday(target)
        phase = (int(iso[-2:]) - 1) // 7
        if not np.all(days < target):
            raise ValueError("Target leaked into features")
        for windex, window in enumerate(WINDOWS):
            recent = local[-window:]
            opposite = other[-window:]
            parts = [p[-window:] for _, p in pooled]
            combined = np.concatenate(parts)
            rate = smooth(recent, long)
            pool = smooth(combined, long)
            local_days = days[-window:]
            local_week = conditional(recent, weekday(local_days) == day, rate)
            week_sets = [p[-window:][weekday(ds[-window:]) == day] for ds, p in pooled]
            pool_week = smooth(np.concatenate(week_sets), pool, 15)
            prior_window = local[-2 * window:-window]
            pool_prior_parts = [xs[-2 * window:-window, side_index] for _, xs, _ in snapshots.values() if len(xs) > window]
            pool_prior = smooth(np.concatenate(pool_prior_parts), pool) if pool_prior_parts else pool
            weights = np.exp(-np.arange(window)[::-1] / max(2, window / 3))
            local_sums = sums[-window:, side_index]
            matches = np.abs(recent[:-1].sum(axis=1) - recent[-1].sum()) < .01
            overlap = recent[:-1] @ recent[-1]
            cross_mask = opposite[:-1] == opposite[-1]
            pooled_pair_match = [p[:-1] == recent[-1] for p in parts]
            pooled_num = sum((p[1:] * mask).sum(axis=0) for p, mask in zip(parts, pooled_pair_match, strict=True))
            pooled_den = sum(mask.sum(axis=0) for mask in pooled_pair_match)
            date_phase = (local_days.astype("datetime64[D]") - local_days.astype("datetime64[D]").astype("datetime64[M]")).astype(int) // 7
            result[i, windex] = [
                rate, smooth(opposite, long), pool, np.mean([smooth(p, long) for p in parts], axis=0),
                local_week, pool_week, .5 * local_week + .5 * rate, .5 * pool_week + .5 * pool,
                rate - smooth(prior_window, long), pool - pool_prior, np.log1p(np.minimum(own_gap, window)),
                np.minimum(own_gap, window) * rate, recent[-1], np.mean(recent[-min(window, 3):], axis=0),
                (weights @ recent) / weights.sum(), transitions(recent, recent[-1], rate),
                conditional(recent[1:], matches, rate),
                conditional(recent[1:], local_sums[:-1] == local_sums[-1], rate),
                conditional(recent[1:], overlap >= 2, rate), rate - pool, np.log1p(np.minimum(other_gap, window)),
                ((recent[1:] * cross_mask).sum(axis=0) + 10 * rate) / (cross_mask.sum(axis=0) + 10),
                (pooled_num + 10 * pool) / (pooled_den + 10), conditional(recent, date_phase == phase, rate),
            ]
    return result


def standardize(values: np.ndarray) -> np.ndarray:
    return (values - values.mean(axis=-1, keepdims=True)) / np.maximum(values.std(axis=-1, keepdims=True), 1e-7)


def hit_vector(scores: np.ndarray, actual: np.ndarray) -> np.ndarray:
    return actual[np.arange(len(actual)), np.argmax(scores, axis=1)].astype(np.int8)


def selection_key(hits: np.ndarray, baseline: np.ndarray, folds: list[np.ndarray]) -> tuple:
    gains = tuple(int((hits[fold] - baseline[fold]).sum()) for fold in folds[:3])
    return (min(gains[1:]), gains[1] + gains[2], gains[0])


def summary(hits: np.ndarray, baseline: np.ndarray, folds: list[np.ndarray], is_open: np.ndarray, iso: np.ndarray) -> dict:
    recent = folds[-1]
    days, index = np.unique(iso[recent], return_inverse=True)
    delta = hits[recent] - baseline[recent]
    day_hits = np.bincount(index, weights=delta)
    day_size = np.bincount(index)
    rng = np.random.default_rng(20261129)
    samples = rng.integers(0, len(days), size=(12000, len(days)))
    dist = 100 * day_hits[samples].sum(axis=1) / day_size[samples].sum(axis=1)
    p = (1 + np.count_nonzero((rng.choice([-1, 1], size=samples.shape) * day_hits).sum(axis=1) >= delta.sum())) / 12001
    return {
        "hits": [int(hits[fold].sum()) for fold in folds],
        "november_open": int(hits[recent & is_open].sum()),
        "november_close": int(hits[recent & ~is_open].sum()),
        "delta_pp": float(100 * delta.mean()),
        "date_bootstrap_CI": np.quantile(dist, [.025, .975]).tolist(),
        "one_sided_date_sign_flip_p": p,
    }


def describe(feat: int, window: int, weight: float) -> str:
    return f"{FEATURES[feat]} / {WINDOWS[window]} draws / weight {weight:+g}"


def research(events: list, history: dict, output: Path) -> None:
    iso = np.array([event[0] for event in events])
    is_open = np.array([event[2] == "open" for event in events])
    actual = np.stack([values(event[3]) for event in events])
    base_probs = np.array([event[4] for event in events])
    if base_probs.shape != actual.shape or not np.all((base_probs > 0) & (base_probs < 1)):
        raise ValueError("Invalid baseline probability export")
    months = np.array([int(day[5:7]) for day in iso])
    folds = [months <= 8, months == 9, months == 10, months == 11]
    sizes = [int(fold.sum()) for fold in folds]
    numbers = features(events, history)
    zs = standardize(numbers)
    base = standardize(base_probs)
    base_hits = hit_vector(base_probs, actual)
    preferred_digit = actual[folds[0]].mean(axis=0).argmax()
    fixed = actual[:, preferred_digit].astype(np.int8)

    specs = list(itertools.product(range(len(FEATURES)), range(len(WINDOWS)), WEIGHTS))
    screen = []
    for feat, window, weight in specs:
        hits = hit_vector(base + weight * zs[:, window, feat], actual)
        screen.append((selection_key(hits, base_hits, folds), (feat, window, weight)))
    screen.sort(key=lambda item: item[0], reverse=True)
    first_spec = screen[0][1]
    feat, window, weight = first_spec
    first = base + weight * zs[:, window, feat]
    first_hits = hit_vector(first, actual)
    distinct = []
    used = {feat}
    for _, spec in screen:
        if spec[0] not in used:
            used.add(spec[0])
            distinct.append(spec)
    incremental = []
    for other_feat, other_window, direction in distinct:
        for amount in (0.0625, .125, .25, .5):
            step = np.sign(direction) * amount
            score = first + step * zs[:, other_window, other_feat]
            hits = hit_vector(score, actual)
            incremental.append((selection_key(hits, base_hits, folds), (other_feat, other_window, step), score, hits))
    increment_key, increment_spec, augmented, augmented_hits = max(incremental, key=lambda item: item[0])
    keep = increment_key > screen[0][0]
    iterative = augmented if keep else first
    iterative_hits = augmented_hits if keep else first_hits

    feature_cut = numbers[:, [1, 3, 5], :, :].reshape(len(actual), -1, 10)
    digit_id = np.broadcast_to(np.eye(10), (len(actual), 10, 10))
    side_id = np.broadcast_to(is_open[:, None, None], (len(actual), 10, 1))
    ml_x = np.concatenate([base_probs[..., None], feature_cut.transpose(0, 2, 1), digit_id, side_id], axis=2)
    labels = actual[folds[0]].ravel()
    learners = [
        (f"logistic C={c}", make_pipeline(StandardScaler(), LogisticRegression(C=c, max_iter=400)))
        for c in (.001, .01, .1, 1)
    ] + [
        (f"boosting {leaves} leaves", HistGradientBoostingClassifier(max_leaf_nodes=leaves, max_iter=80,
            learning_rate=.04, l2_regularization=5, min_samples_leaf=120, random_state=38))
        for leaves in (3, 7, 15)
    ]
    ml = []
    for name, model in learners:
        model.fit(ml_x[folds[0]].reshape(-1, ml_x.shape[-1]), labels)
        score = model.predict_proba(ml_x.reshape(-1, ml_x.shape[-1]))[:, 1].reshape(actual.shape)
        score = standardize(score)
        for mix in (.15, .35, .65, 1.0):
            blended = (1 - mix) * iterative + mix * score
            hits = hit_vector(blended, actual)
            ml.append((selection_key(hits, base_hits, folds), f"{name} / ML weight {mix:g}", hits))
    ml_key, ml_name, ml_hits = max(ml, key=lambda item: item[0])

    # Freeze one candidate using October and September only before calculating November statistics.
    contenders = [(screen[0][0], "single feature", first_hits),
                  (selection_key(iterative_hits, base_hits, folds), "iterative", iterative_hits),
                  (ml_key, "learned blend", ml_hits)]
    eligible = [entry for entry in contenders if entry[0][0] > 0 and entry[0][2] >= 0]
    selected = max(eligible, key=lambda item: item[0]) if eligible else (None, "V2 baseline", base_hits)

    output.mkdir(parents=True, exist_ok=True)
    by_month = np.stack([actual[months == month].mean(axis=0) for month in range(7, 12)])
    market_order = sorted({event[1] for event in events})
    groups = np.array([event[1] for event in events])
    by_market = np.stack([actual[groups == market].mean(axis=0) for market in market_order])
    fixed_by_side = [int((folds[-1] & selector).sum()) for selector in (is_open, ~is_open)]
    result = {
        "draws": sizes, "november_side_draws": fixed_by_side, "source_period": [str(min(iso)), str(max(iso))],
        "fixed_digit": int(preferred_digit), "variant_counts": [len(specs), len(incremental), len(ml)],
        "baseline": summary(base_hits, base_hits, folds, is_open, iso),
        "fixed": summary(fixed, base_hits, folds, is_open, iso),
        "first": {"rule": describe(*first_spec), **summary(first_hits, base_hits, folds, is_open, iso)},
        "increment": {"rule": describe(*increment_spec), "kept": keep, **summary(iterative_hits, base_hits, folds, is_open, iso)},
        "ml": {"rule": ml_name, **summary(ml_hits, base_hits, folds, is_open, iso)},
        "selected": selected[1],
        "eligible_families": len(eligible),
        "family_counts": {
            family: sum(key[0] > 0 and key[2] >= 0 for key, spec in screen if spec[0] == index)
            for index, family in enumerate(FEATURES)
        },
    }
    (output / "results.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    with (output / "candidate-screen.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["family", "window", "weight", "development_gain", "september_plus_october_gain", "smaller_validation_month_gain"])
        for key, (feat, win, weight) in screen:
            writer.writerow([FEATURES[feat], WINDOWS[win], weight, key[2], key[1], key[0]])
    chart(output, by_month, by_market, market_order, result)
    print(json.dumps(result, indent=2), flush=True)


def chart(output: Path, by_month: np.ndarray, by_market: np.ndarray, markets: list[str], result: dict) -> None:
    fig, axes = plt.subplots(2, 2, figsize=(13, 9), layout="constrained")
    fig.suptitle("V2 one-digit appearance backtest | Monday–Thursday", fontsize=19, weight="bold")
    heat_options = dict(cmap="RdBu_r", vmin=.19, vmax=.36, aspect="auto")
    for ax, matrix, labels, title in (
        (axes[0, 0], by_month, ["July", "August", "September", "October", "November"], "Observed digit frequency by month"),
        (axes[1, 0], by_market, markets, "Observed digit frequency by market"),
    ):
        heat = ax.imshow(matrix, **heat_options)
        ax.set(title=title, xticks=range(10), yticks=range(len(labels)), yticklabels=labels, xlabel="Digit")
        fig.colorbar(heat, ax=ax, format=matplotlib.ticker.PercentFormatter(xmax=1))
    ax = axes[0, 1]
    labels = ["Development", "September", "October", "November"]
    for key, name, color, style in [
        ("baseline", "V2 baseline", "#25284c", "-"), ("fixed", "Fixed digit", "#9ba1b0", ":"),
        ("first", "Single feature", "#c25034", "--"), ("increment", "Iterative", "#168776", "-"),
        ("ml", "Learned blend", "#3981b3", "-"),
    ]:
        pct = np.array(result[key]["hits"]) / np.array(result["draws"]) * 100
        ax.plot(labels, pct, style, label=name, color=color, marker="o")
    ax.set(title="One-digit hit rate by evaluation period", ylabel="Hit rate (%)")
    ax.legend(fontsize=8)
    ax = axes[1, 1]
    names = ("first", "increment", "ml", "fixed")
    for i, name in enumerate(names):
        point = result[name]["delta_pp"]
        low, high = result[name]["date_bootstrap_CI"]
        ax.errorbar(point, i, xerr=[[point-min(low, point)], [max(high, point)-point]], fmt="o", color="#168776", capsize=4)
    ax.axvline(0, color="#25284c", linewidth=1)
    ax.set(yticks=range(len(names)), yticklabels=["Single feature", "Iterative", "Learned blend", "Fixed digit"],
           title="November change relative to V2", xlabel="Percentage points and 95% date-bootstrap intervals")
    fig.savefig(output / "historical-patterns.png", dpi=175)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("marginals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    events, history, months = read_inputs(args.source, args.marginals)
    print(f"Loaded {len(events)} panels across market-date counts {months}", flush=True)
    research(events, history, args.output)


if __name__ == "__main__":
    main()
