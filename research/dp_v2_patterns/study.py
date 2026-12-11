"""Compare past-only chart patterns with the released V2 SP/DP probabilities."""

import argparse
import gzip
import json
from calendar import monthrange
from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logit
from sklearn.feature_extraction import DictVectorizer
from sklearn.metrics import average_precision_score


GROUPS = (
    "market", "market_weekday", "calendar", "recent", "yesterday", "weekday_lag", "month_lag",
    "rolling", "peers", "open_kind", "open_context", "popularity",
)
PHASES = ("open", "close_before_open", "close_after_open")
SPLITS = {
    "fit": ("2025-07-01", "2026-04-30"),
    "selection": ("2026-05-01", "2026-07-31"),
    "audit": ("2026-08-01", "2026-12-01"),
    "extension": ("2026-12-02", "2026-12-09"),
}
SourceRow = tuple[date, str, str]
Features = dict[str, float | str]


def kind(panel: str) -> int:
    return len(set(panel))


def sutta(panel: str) -> int:
    return sum(map(int, panel)) % 10


def panel_features(panel: str) -> Features:
    digits = list(map(int, panel))
    counts = Counter(digits)
    return {
        "panel": panel,
        "kind": str(kind(panel)),
        "sutta": str(sutta(panel)),
        "sum": sum(digits) / 10,
        "spread": (max(digits) - min(digits)) / 5,
        "even": sum(digit % 2 == 0 for digit in digits),
        "repeated": str(next((digit for digit, count in counts.items() if count > 1), "none")),
        **{f"contains_{digit}": 1 for digit in counts},
    }


def draw_features(row: SourceRow | None) -> Features:
    if row is None:
        return {"missing": 1}
    _, op, cl = row
    return {
        **{f"open_{key}": value for key, value in panel_features(op).items()},
        **{f"close_{key}": value for key, value in panel_features(cl).items()},
        "jodi": f"{sutta(op)}{sutta(cl)}",
        "jodi_delta": str((sutta(cl) - sutta(op)) % 10),
        "jodi_double": int(sutta(op) == sutta(cl)),
        "digit_overlap": len(set(op) & set(cl)),
    }


def rate(panels: list[str]) -> float:
    return (sum(kind(panel) == 2 for panel in panels) + 2) / (sum(kind(panel) != 1 for panel in panels) + 8)


def previous_month(day: date) -> date | None:
    end = day.replace(day=1) - timedelta(days=1)
    return end.replace(day=day.day) if day.day <= end.day else None


def history_cutoff(day: date) -> date:
    year, month = divmod(day.year * 12 + day.month - 1 - 28, 12)
    return date(year, month + 1, min(day.day, monthrange(year, month + 1)[1]))


def build_features(
    day: date, market: str, side: int, known_open: str | None, history: list[SourceRow],
    peers: dict[date, list[tuple[str, str, str]]],
) -> dict[str, Features]:
    lookup = {row[0]: row for row in history}
    own_panels = [row[side] for row in history]
    weekday = day.weekday()
    last_weekday = [row for row in history if row[0].weekday() == weekday]
    last_gap = len(own_panels) - 1 - next(
        (i for i in range(len(own_panels) - 1, -1, -1) if kind(own_panels[i]) == 2), -1,
    )
    recent: Features = {"days_since_last_draw": min((day - history[-1][0]).days, 14) / 7}
    for lag in (1, 2, 3, 5, 10):
        row = history[-lag] if len(history) >= lag else None
        recent.update({f"draw_{lag}_{key}": value for key, value in draw_features(row).items()})
    for lag in (2, 3, 4):
        recent[f"sequence_{lag}"] = "".join(str(kind(panel)) for panel in own_panels[-lag:])
    weekday_lag = draw_features(last_weekday[-1] if last_weekday else None)
    for weeks in (1, 2, 4):
        row = lookup.get(day - timedelta(weeks=weeks))
        weekday_lag.update({f"week_{weeks}_{key}": value for key, value in draw_features(row).items()})
    rolling: Features = {"dp_gap_draws": min(last_gap, 20) / 10}
    for window in (3, 5, 10, 20, 40, 90, 180):
        rows = history[-window:]
        for position in (1, 2):
            rolling[f"draw_rate_{position}_{window}"] = 4 * (rate([row[position] for row in rows]) - 0.25)
    rolling["same_weekday_rate"] = 4 * (rate([row[side] for row in last_weekday[-52:]]) - 0.25)

    cross: Features = {}
    for window in (1, 2, 3, 7, 14, 28):
        rows = [row for lag in range(1, window + 1) for row in peers.get(day - timedelta(days=lag), ())
                if row[0] != market]
        cross[f"marketdays_{window}"] = len(rows) / (12 * window)
        for position in (1, 2):
            cross[f"prior_share_{position}_{window}"] = 4 * (rate([row[position] for row in rows]) - 0.25)
        if window == 1:
            dp_count = sum(kind(panel) == 2 for _, op, cl in rows for panel in (op, cl))
            dp_markets = sum(kind(op) == 2 or kind(cl) == 2 for _, op, cl in rows)
            cross["dp_panels_yesterday"] = dp_count / 8
            cross["dp_markets_yesterday"] = dp_markets / 6
            cross["at_least_eight_dp_yesterday"] = int(dp_count >= 8)
            for peer, op, cl in rows:
                cross[f"{peer}_kind_pair"] = f"{kind(op)}{kind(cl)}"
                cross[f"{peer}_open_sutta"] = str(sutta(op))
                cross[f"{peer}_close_sutta"] = str(sutta(cl))

    lag_panel = own_panels[-1]
    same_type = [panel for panel in own_panels if kind(panel) == kind(lag_panel)]
    popularity: Features = {"last_panel_share": 10 * same_type.count(lag_panel) / len(same_type)}
    last_close_sutta = sutta(history[-1][2])
    last_jodi = (sutta(history[-1][1]), last_close_sutta)
    popularity["last_jodi_share"] = 10 * sum((sutta(op), sutta(cl)) == last_jodi for _, op, cl in history) / len(history)
    popularity["last_close_sutta_share"] = sum(sutta(cl) == last_close_sutta for _, _, cl in history) / len(history)
    if known_open is None:
        open_kind: Features = {}
        open_context: Features = {}
    else:
        open_context = panel_features(known_open)
        open_kind = {"kind": str(kind(known_open)), "market_kind": f"{market}|{kind(known_open)}"}
        open_context["market_sutta"] = f"{market}|{sutta(known_open)}"
        open_kind["weekday_kind"] = f"{weekday}|{kind(known_open)}"
        open_context["last_close_overlap"] = len(set(known_open) & set(history[-1][2]))
        open_kind["matching_open_kind_rate"] = 4 * (rate([
            cl for _, op, cl in history if kind(op) == kind(known_open)
        ]) - 0.25)
        open_context["matching_open_sutta_rate"] = 4 * (rate([
            cl for _, op, cl in history if sutta(op) == sutta(known_open)
        ]) - 0.25)
        open_context["matching_open_panel_rate"] = 4 * (rate([
            cl for _, op, cl in history if op == known_open
        ]) - 0.25)
        similar_opens = [cl for _, op, cl in history if kind(op) == kind(known_open)
                         and len(set(op) & set(known_open)) >= 2]
        open_context["similar_open_rate"] = 4 * (rate(similar_opens) - 0.25)
        popularity["known_open_share"] = 10 * sum(op == known_open for _, op, _ in history) / len(history)

    month_day = previous_month(day)
    return {
        "market": {"name": market, "weekday": str(weekday)},
        "market_weekday": {"market_weekday": f"{market}|{weekday}"},
        "calendar": {"day": str(day.day), "month": str(day.month), "week_of_month": str((day.day - 1) // 7 + 1),
                     "month_end": int((day + timedelta(days=3)).month != day.month)},
        "recent": recent,
        "yesterday": draw_features(lookup.get(day - timedelta(days=1))),
        "weekday_lag": weekday_lag,
        "month_lag": draw_features(lookup.get(month_day) if month_day else None),
        "rolling": rolling,
        "peers": cross,
        "open_kind": open_kind,
        "open_context": open_context,
        "popularity": popularity,
    }


@dataclass(frozen=True)
class Sample:
    day: str
    market: str
    outcome: int
    baseline: float
    features: dict[str, Features]


def samples(source: Path, ledgers: list[Path]) -> dict[str, list[Sample]]:
    with gzip.open(source, "rt", encoding="utf-8") as file:
        charts = json.load(file)["charts"]
    history: dict[str, list[SourceRow]] = {}
    peers: dict[date, list[tuple[str, str, str]]] = {}
    for market, rows in charts.items():
        if market == "Supreme Night":
            continue  # The established 13-market replay does not include it.
        complete = {}
        for iso, op, cl in rows:
            if not op or not cl:
                continue
            day = date.fromisoformat(iso)
            if complete.setdefault(day, (op, cl)) != (op, cl):
                raise ValueError(f"Conflicting chart outcomes for {market} {iso}")
        history[market] = [(day, *pair) for day, pair in sorted(complete.items())]
        if market != "Supreme Day":
            for day, op, cl in history[market]:
                peers.setdefault(day, []).append((market, op, cl))
    results: dict[str, list[Sample]] = {phase: [] for phase in PHASES}
    seen: set[tuple[str, str]] = set()
    actual_by_date = {market: {d: (op, cl) for d, op, cl in rows} for market, rows in history.items()}
    for path in ledgers:
        with path.open(encoding="utf-8-sig") as file:
            for line in file:
                row = json.loads(line)
                iso, market = row["date"], row["market"]
                day = date.fromisoformat(iso)
                op, cl = actual_by_date[market][day]
                if (op, cl) != (row["open"], row["close"]) or (iso, market) in seen:
                    raise ValueError(f"Inconsistent replay row for {market} {iso}")
                seen.add((iso, market))
                cutoff = history_cutoff(day)
                prior = [result for result in history[market] if cutoff <= result[0] < day]
                for index, (phase, side, panel) in enumerate(zip(PHASES, (1, 2, 2), (op, cl, cl), strict=True)):
                    if kind(panel) == 1:
                        continue
                    probability = row["baseline"][index]
                    if not 0 < probability < 1 or len(prior) < 180:
                        raise ValueError(f"Invalid baseline input for {market} {iso} {phase}")
                    features = build_features(day, market, side, op if index == 2 else None, prior, peers)
                    results[phase].append(Sample(iso, market, int(kind(panel) == 2), probability, features))
    start = date.fromisoformat(SPLITS["fit"][0])
    end = date.fromisoformat(SPLITS["extension"][1])
    expected = {(day.isoformat(), market) for market, rows in history.items() for day, _, _ in rows
                if start <= day <= end and sum(history_cutoff(day) <= prior < day for prior, _, _ in rows) >= 180}
    if seen != expected:
        raise ValueError(f"Replay coverage mismatch: {len(expected - seen)} missing, {len(seen - expected)} extra")
    for rows in results.values():
        rows.sort(key=lambda row: (row.day, row.market))
    return results


def fit_offset(rows: list[Sample], training: np.ndarray, groups: tuple[str, ...], penalty: float) -> tuple[np.ndarray, dict[str, float]]:
    baseline = logit([row.baseline for row in rows])
    y = np.array([row.outcome for row in rows])[training]
    vectorizer = DictVectorizer()
    features = [{f"{group}/{key}": value for group in groups for key, value in row.features[group].items()}
                | {"intercept": 1.0} for row in rows]
    fit = vectorizer.fit_transform([row for row, active in zip(features, training, strict=True) if active])
    prior = baseline[training]
    regularization = np.full(fit.shape[1], penalty)
    regularization[vectorizer.vocabulary_["intercept"]] = 0

    def objective(weights: np.ndarray) -> tuple[float, np.ndarray]:
        scores = prior + fit @ weights
        loss = np.logaddexp(0, scores).sum() - scores @ y + 0.5 * np.dot(regularization, weights**2)
        gradient = fit.T @ (expit(scores) - y) + regularization * weights
        return loss, gradient

    result = minimize(objective, np.zeros(fit.shape[1]), jac=True, method="L-BFGS-B", options={"maxiter": 400})
    if not result.success:
        raise RuntimeError(str(result.message))
    weights = dict(zip(vectorizer.get_feature_names_out(), result.x.tolist(), strict=True))
    return expit(baseline + vectorizer.transform(features) @ result.x), weights


def measure(y: np.ndarray, p: np.ndarray, days: np.ndarray) -> dict[str, float | int | None]:
    top = np.concatenate([indices[np.argsort(-p[indices], kind="stable")[:5]]
                          for day in np.unique(days) if len(indices := np.flatnonzero(days == day)) >= 5])
    called = p > 0.5
    return {
        "panels": len(y), "dp": int(y.sum()), "days": len(np.unique(days)),
        "brier": float(np.mean((p - y)**2)),
        "log_loss": float(-np.mean(np.where(y, np.log(p), np.log1p(-p)))),
        "average_precision": float(average_precision_score(y, p)),
        "top5_dp_hits": int(y[top].sum()), "top5_calls": len(top),
        "dp_calls": int(called.sum()), "dp_hits": int(y[called].sum()), "max_dp_probability": float(p.max()),
        "dp_precision": float(y[called].mean()) if called.any() else None,
        "dp_recall": float(y[called].sum() / y.sum()),
        "sp_dp_accuracy": float((y == called).mean()),
    }


def threshold_scores(y: np.ndarray, p: np.ndarray) -> dict[str, dict[str, float | int | None]]:
    scores = {}
    for threshold in (0.30, 0.35, 0.40, 0.45, 0.50):
        mask = p > threshold
        hits = int(y[mask].sum())
        scores[f"{threshold:.2f}"] = {"calls": int(mask.sum()), "hits": hits,
                                      "precision": float(y[mask].mean()) if mask.any() else None,
                                      "recall": float(hits / y.sum())}
    return scores


def brier_interval(y: np.ndarray, baseline: np.ndarray, candidate: np.ndarray, days: np.ndarray) -> list[float]:
    weeks = np.array([(date.fromisoformat(day).toordinal() - 1) // 7 for day in days])
    loss_gain = (y - baseline)**2 - (y - candidate)**2
    blocks = np.array([(loss_gain[weeks == week].sum(), (weeks == week).sum()) for week in np.unique(weeks)])
    picks = np.random.default_rng(20261211).integers(0, len(blocks), size=(4000, len(blocks)))
    sums = blocks[picks].sum(axis=1)
    return np.quantile(sums[:, 0] / sums[:, 1], [0.025, 0.975]).tolist()


def evaluate(rows: list[Sample], phase: str) -> dict:
    days = np.array([row.day for row in rows])
    y = np.array([row.outcome for row in rows])
    baseline = np.array([row.baseline for row in rows])
    masks = {name: (start <= days) & (days <= end) for name, (start, end) in SPLITS.items()}
    if any(not mask.any() for mask in masks.values()):
        raise ValueError(f"Missing replay date block for {phase}")
    available = tuple(group for group in GROUPS
                      if group not in {"open_kind", "open_context"} or phase == "close_after_open")
    families = {group: (group,) for group in available}
    families["calibration"] = ()
    families["market_calendar"] = ("market", "calendar")
    families["market_weekday"] = ("market", "market_weekday")
    families["transitions"] = ("recent", "yesterday", "weekday_lag", "month_lag", "rolling")
    families["all"] = available
    if phase == "close_after_open":
        families["market_open_kind"] = ("market", "open_kind")
        families["market_open_context"] = ("market", "open_kind", "open_context")
    fitted = {"v2": baseline, "fixed_25": np.full(len(rows), 0.25)}
    fits = {}
    for family, groups in families.items():
        for penalty in ((12,) if not groups else (4, 12, 60)):
            name = f"{family}:{penalty}"
            fitted[name], fits[name] = fit_offset(rows, masks["fit"], groups, penalty)
    counts = {name: len(weights) - 1 for name, weights in fits.items()}
    forecasts = {name: {split: measure(y[mask], p[mask], days[mask]) for split, mask in masks.items() if split != "fit"}
                 for name, p in fitted.items()}
    controls = ("v2", "calibration:12")
    selection = {name: metrics["selection"] for name, metrics in forecasts.items()}
    candidates = [name for name in counts if all(
        selection[name]["brier"] < selection[control]["brier"] and
        selection[name]["average_precision"] > selection[control]["average_precision"] for control in controls
    )]
    winner = min(candidates, key=lambda name: selection[name]["brier"], default=None)
    intervals = {}
    if winner is not None:
        for split in ("audit", "extension"):
            mask = masks[split]
            intervals[split] = {control: brier_interval(y[mask], fitted[control][mask], fitted[winner][mask], days[mask])
                                for control in controls}
    passes = winner is not None and all(
        intervals["audit"][control][0] > 0
        and forecasts[winner]["audit"]["average_precision"] > forecasts[control]["audit"]["average_precision"]
        and forecasts[winner]["audit"]["top5_dp_hits"] >= forecasts[control]["audit"]["top5_dp_hits"]
        and forecasts[winner]["extension"]["log_loss"] <= forecasts[control]["extension"]["log_loss"]
        for control in controls
    )
    calls = {split: {name: threshold_scores(y[mask], fitted[name][mask]) for name in ("v2", winner) if name}
             for split, mask in masks.items() if split in {"audit", "extension"}}
    return {"training_panels": int(masks["fit"].sum()), "variants": len(counts), "null_and_feature_counts": counts,
            "selected": winner, "selected_weights": fits.get(winner), "passes_promotion_gate": passes,
            "selected_brier_gain_95_interval": intervals, "threshold_diagnostics": calls,
            "scores": forecasts}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("ledgers", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    all_samples = samples(args.source, args.ledgers)
    result = {"splits": SPLITS, "phases": {phase: evaluate(rows, phase) for phase, rows in all_samples.items()}}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
