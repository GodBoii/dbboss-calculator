"""Retrospective DP occurrence and conditional panel ranking. No live calls."""

import argparse
import csv
import gzip
import json
from collections import defaultdict, deque
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.special import log_softmax, softmax
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[2]
TEST = "2026-01-01"
DIGITS = "1234567890"
PANELS = sorted(
    "".join(sorted(a + a + b, key=DIGITS.index))
    for a in DIGITS
    for b in DIGITS
    if a != b
)
INDEX = {p: i for i, p in enumerate(PANELS)}
REP = np.array([int(next(x for x in p if p.count(x) == 2)) for p in PANELS])
SINGLE = np.array([sum(map(int, p)) - 2 * r for p, r in zip(PANELS, REP)])
SUM = (2 * REP + SINGLE) % 10
MEMBER = np.eye(10)[REP] + np.eye(10)[SINGLE]


def load_rows() -> list[tuple[str, str, str, str]]:
    reports = ROOT / "backtest_reports"
    with gzip.open(reports / "2026-12-04/panel-top40-dec05-chart.json.gz") as f:
        charts = json.load(f)["charts"]
    extension = json.loads(
        (reports / "2026-12-18-sutta-input.json").read_text(encoding="utf-8-sig")
    )["charts"]
    rows = {}

    def add(day, m, o, c):
        date.fromisoformat(day)
        for p in (o, c):
            if (
                len(p) != 3
                or any(d not in DIGITS for d in p)
                or (len(set(p)) == 2 and p not in INDEX)
            ):
                raise ValueError((day, m, p))
        if rows.setdefault((day, m), (o, c)) != (o, c):
            raise ValueError(f"Conflicting results {day} {m}")

    with (ROOT / "research/dp_only_v1/chart_rows.csv").open(encoding="utf-8-sig") as f:
        for day, m, o, c in list(csv.reader(f))[1:]:
            if m in charts and "2020-01-01" <= day < "2024-07-29":
                add(day, m, o, c)
    for source in (charts, extension):
        for m, history in source.items():
            for day, o, c in history:
                if day < "2026-12-18":
                    add(day, m, o, c)
    return [(d, m, *rows[d, m]) for d, m in sorted(rows)]


def overlap(p: str) -> list[np.ndarray]:
    present = np.array([str(i) in p for i in range(10)])
    return [present[REP], present[SINGLE], SUM == (sum(map(int, p)) % 10 if p else -1)]


def features(rows):
    # All market-wide updates wait until the entire date has been scored.
    counts = defaultdict(lambda: np.zeros(90))
    recent = deque()
    history = defaultdict(list)
    events = []
    x = []
    by_day = defaultdict(list)
    for d, m, o, c in rows:
        by_day[d].append((m, o, c))
    for d in sorted(by_day):
        today = date.fromisoformat(d)
        wd = today.weekday()
        while recent and (today - recent[0][0]).days > 90:
            _, i = recent.popleft()
            counts["recent"][i] -= 1
        updates = []
        for m, o, c in by_day[d]:
            for side, p in (("Open", o), ("Close", c)):
                slot = (m, side)
                prev = history[slot]
                known = o if side == "Close" else ""
                keys = ["all", side, slot, (side, wd), "recent"]
                if d >= "2022-01-01":
                    base = counts["all"]
                    fields = [
                        np.log(counts[k] + s) for k, s in zip(keys, [5, 5, 8, 5, 5])
                    ]
                    for idx in (REP, SINGLE, SUM):
                        fields.append(np.log(10 + np.bincount(idx, weights=base)[idx]))
                    fields += overlap(known) + overlap(prev[-1] if prev else "")
                    x.append(np.stack(fields, axis=1))
                    flags = [int(t in INDEX) for t in prev[-60:]]
                    events.append(
                        (
                            d,
                            m,
                            side,
                            p,
                            INDEX.get(p, -1),
                            wd,
                            int(known in INDEX),
                            flags[-1] if flags else 0,
                            *[
                                (sum(flags[-n:]) + 2) / (min(len(flags), n) + 8)
                                for n in (7, 60)
                            ],
                        )
                    )
                updates.append((slot, p, keys))
        for slot, p, keys in updates:
            history[slot].append(p)
            if p in INDEX:
                for k in keys:
                    counts[k][INDEX[p]] += 1
                recent.append((today, INDEX[p]))
    frame = pd.DataFrame(
        events,
        columns=[
            "date",
            "market",
            "side",
            "panel",
            "target",
            "weekday",
            "open_dp",
            "last",
            "short",
            "long",
        ],
    )
    return frame, np.asarray(x, dtype=np.float32)


def fit_ranker(x, y):
    def objective(w):
        logp = log_softmax(x @ w, axis=1)
        loss = -logp[np.arange(len(y)), y].sum() + 50 * (w @ w)
        error = np.exp(logp)
        error[np.arange(len(y)), y] -= 1
        return loss, np.einsum("ij,ijk->k", error, x) + 100 * w

    fit = minimize(objective, np.zeros(x.shape[2]), jac=True, method="L-BFGS-B")
    if not fit.success:
        raise RuntimeError(fit.message)
    return fit.x


def timing(frame, train):
    data = frame.assign(
        slot=frame.market + "/" + frame.side,
        session=frame.side + "/" + frame.weekday.astype(str),
    )
    simple = pd.get_dummies(data[["slot", "session", "open_dp"]], dtype=float)
    full = pd.concat([simple, data[["last", "short", "long"]]], axis=1)
    y = frame.target.ge(0).to_numpy()
    scores = {}
    for name, model, f in [
        ("constant", None, None),
        (
            "schedule",
            LogisticRegression(C=0.2, max_iter=500),
            simple.drop(columns="open_dp"),
        ),
        ("open_known", LogisticRegression(C=0.2, max_iter=500), simple),
        ("recent", LogisticRegression(C=0.2, max_iter=500), full),
        (
            "tree",
            HistGradientBoostingClassifier(
                max_iter=65,
                max_leaf_nodes=7,
                min_samples_leaf=120,
                early_stopping=False,
                random_state=42,
            ),
            full,
        ),
    ]:
        scores[name] = (
            np.full((~train).sum(), y[train].mean())
            if model is None
            else model.fit(f[train], y[train]).predict_proba(f[~train])[:, 1]
        )
    return scores


def interval(frame, values):
    """Paired weekly bootstrap, preserving dependence within calendar weeks."""
    weeks = pd.to_datetime(frame.date).dt.to_period("W")
    groups = (
        pd.DataFrame({"v": values, "week": weeks.to_numpy()})
        .groupby("week")
        .v.agg(["sum", "size"])
        .to_numpy()
    )
    samples = np.random.default_rng(42).integers(len(groups), size=(5000, len(groups)))
    total = groups[samples].sum(axis=1)
    return np.round(np.quantile(total[:, 0] / total[:, 1], [0.025, 0.975]), 6)


def hits(probs, y, k):
    picks = np.argsort(-probs, axis=1, kind="stable")[:, :k]
    return (picks == y[:, None]).any(axis=1)


def evaluate(frame, x, output=None):
    train = (frame.date < TEST).to_numpy()
    timing_scores = timing(frame, train)
    y = frame.target.to_numpy()
    mask = train & (y >= 0)
    weights = fit_ranker(x[mask], y[mask])
    test = frame[~train].reset_index(drop=True)
    y = y[~train]
    dp = y >= 0
    x = x[~train]
    print("Training / evaluation / DPs", train.sum(), len(test), dp.sum())
    brier = {}
    for name, p in timing_scores.items():
        brier[name] = (dp - p) ** 2
        print(
            name,
            "Brier, log loss, maximum",
            np.round([brier[name].mean(), log_loss(dp, p), p.max()], 6),
        )
    print(
        "Open-known minus schedule Brier CI",
        interval(test, brier["open_known"] - brier["schedule"]),
    )
    print(
        "Tree minus schedule Brier CI",
        interval(test, brier["tree"] - brier["schedule"]),
    )
    # Rank before any Open result is available, sharing credit across ties.
    schedule = test.assign(prob=timing_scores["schedule"], actual=dp)
    best = schedule[schedule.prob == schedule.groupby("date").prob.transform("max")]
    daily = best.groupby("date").actual.mean() - schedule.groupby("date").actual.mean()
    print(
        "Best daily slot vs daily baseline",
        len(daily),
        best.groupby("date").actual.mean().mean(),
        schedule.groupby("date").actual.mean().mean(),
        interval(daily.reset_index(), daily.to_numpy()),
    )
    timing_p = timing_scores["open_known"]
    test["pre_open_probability"] = timing_scores["schedule"]
    test["tree_probability"] = timing_scores["tree"]
    test["dp_probability"] = timing_p
    test["decision"] = np.where(timing_p >= 0.90, "research only", "abstain")
    print(
        test.assign(actual=dp)
        .groupby(
            ["side", pd.cut(timing_p, [0, 0.2, 0.25, 0.3, 0.35, 1])], observed=True
        )
        .agg({"actual": ["size", "mean"], "dp_probability": "mean"})
    )
    valid = np.flatnonzero(dp)
    ranks = {
        "uniform": np.full((len(y), 90), 1 / 90),
        "frequency": softmax(x[:, :, 0].astype(float), axis=1),
        "joint": softmax(x @ weights, axis=1),
    }
    losses = {}
    for name, q in ranks.items():
        losses[name] = -np.log(q[valid, y[valid]])
        print(name, "conditional log loss", round(losses[name].mean(), 6))
        if name == "uniform":
            continue
        for label, transform in [
            ("contains", MEMBER),
            ("repeat", np.eye(10)[REP]),
            ("single", np.eye(10)[SINGLE]),
        ]:
            probs = q @ transform
            pick = probs.argmax(axis=1)
            hit = dp & (transform[y, pick] > 0)
            print(
                label,
                hit.sum(),
                "Open/Close",
                hit[test.side == "Open"].sum(),
                hit[test.side == "Close"].sum(),
            )
            if name == "joint":
                test[label] = pick
                test[label + "_probability"] = timing_p * probs.max(axis=1)
        for k in (1, 9, 18, 30):
            hit = hits(q, y, k)
            print(
                "top",
                k,
                hit.sum(),
                "Open/Close",
                hit[test.side == "Open"].sum(),
                hit[test.side == "Close"].sum(),
            )
    print(
        "Rank loss difference CI vs frequency",
        interval(test[dp], losses["joint"] - losses["frequency"]),
    )
    print(
        "Rank loss difference CI vs uniform",
        interval(test[dp], losses["joint"] - losses["uniform"]),
    )
    q = ranks["joint"]
    for label, hit, k in [
        ("contains", dp & (MEMBER[y, test.contains.to_numpy()] > 0), 18),
        ("repeat", dp & (REP[y] == test.repeat.to_numpy()), 9),
        ("single", dp & (SINGLE[y] == test.single.to_numpy()), 9),
        ("top18", hits(q, y, 18), 18),
        ("top30", hits(q, y, 30), 30),
    ]:
        net = 300 * hit.astype(float) / k - 0.90
        print(
            label,
            "net per unit, CI, half-year hits",
            round(net.mean(), 5),
            interval(test, net),
            hit[test.date < "2026-07"].sum(),
            hit[test.date >= "2026-07"].sum(),
        )
    print("First half draws", sum(test.date < "2026-07"))
    for cutoff in (0.30, 0.35, 0.40):
        selected = timing_p >= cutoff
        print(
            "Timing >=",
            cutoff,
            "draws, DP, contains, top18",
            selected.sum(),
            dp[selected].sum(),
            (dp & (MEMBER[y, test.contains.to_numpy()] > 0))[selected].sum(),
            hits(q, y, 18)[selected].sum(),
        )
    if output:
        test.drop(columns=["target"]).to_csv(output, index=False, float_format="%.7f")
        test[["date", "market", "side"]].join(
            pd.DataFrame(q * timing_p[:, None], columns=PANELS)
        ).to_csv(output.with_suffix(".panels.csv"), index=False, float_format="%.9f")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        type=Path,
        help="Optional historical predictions CSV and companion .panels.csv",
    )
    with threadpool_limits(limits=1):
        evaluate(*features(load_rows()), parser.parse_args().output)
