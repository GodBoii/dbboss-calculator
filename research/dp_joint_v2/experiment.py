"""Compare strictly earlier market signals, digit roles and frozen V3."""

import json
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.ensemble import HistGradientBoostingClassifier
from threadpoolctl import threadpool_limits

from research.dp_joint_v1 import replay as base
from research.dp_panel_v3 import research as v3

# Fitted feature schedule in src/lib/market-schedule.ts, minutes since midnight IST.
TIMES = {
    "Sridevi": (695, 755),
    "Time Bazar": (790, 850),
    "Madhur Day": (810, 870),
    "Rajdhani Day": (905, 1025),
    "Milan Day": (910, 1030),
    "Supreme Day": (935, 1055),
    "Kalyan": (945, 1065),
    "Sridevi Night": (1155, 1215),
    "Madhur Night": (1230, 1350),
    "Supreme Night": (1245, 1365),
    "Milan Night": (1265, 1385),
    "Rajdhani Night": (1295, 1425),
    "Kalyan Night": (1305, 1425),
    "Main Bazar": (1320, 1450),
}
R, S = base.REP, base.SINGLE


def context(frame, delay=30):
    """Exclude the target market, simultaneous releases and recent unconfirmed results."""
    if delay < 1:
        raise ValueError("Delay must exclude simultaneous results")
    n = len(frame)
    times = np.array(
        [TIMES[m][int(s == "Close")] for m, s in zip(frame.market, frame.side)]
    )
    market = frame.market.to_numpy()
    target = frame.target.to_numpy()
    cluster = np.zeros((n, 4))
    links = np.zeros((n, 2 * len(TIMES)))
    roles = np.zeros((n, 90, 8), dtype=np.float32)
    slots = np.array(
        [
            2 * list(TIMES).index(m) + int(s == "Close")
            for m, s in zip(market, frame.side)
        ]
    )
    for day in frame.groupby("date").indices.values():
        day = day[np.argsort(times[day], kind="stable")]
        for i in day:
            prior = day[(times[day] <= times[i] - delay) & (market[day] != market[i])]
            dp = target[prior] >= 0
            links[i, slots[prior]] = np.where(dp, 1, -1)
            cluster[i] = [
                len(dp),
                dp.sum(),
                (dp.sum() + 1) / (len(dp) + 4),
                dp[-4:].sum(),
            ]
            earlier = target[prior[dp]]
            if len(earlier):
                for j, idx in enumerate((R, S)):
                    count = np.bincount(idx[earlier], minlength=10)
                    roles[i, :, 2 * j] = count[R]
                    roles[i, :, 2 * j + 1] = count[S]
            if frame.open_dp.iat[i]:
                o = target[
                    day[(market[day] == market[i]) & (slots[day] % 2 == 0)]
                ].item()
                roles[i, :, 4:] = np.stack(
                    [R == R[o], S == R[o], R == S[o], S == S[o]], axis=1
                )
    return cluster, links, roles


def drift(frame):
    daily = (
        frame.assign(hit=frame.target.ge(0)).groupby("date").hit.agg(["sum", "size"])
    )
    values = []
    for k in (1, 7, 28, 90):
        prior = daily.shift().rolling(k, min_periods=1).sum()
        values.append(
            frame.date.map((prior["sum"] + 2) / (prior["size"] + 8)).fillna(0.25)
        )
    return np.column_stack(values)


def tree(f, y, train):
    model = HistGradientBoostingClassifier(
        max_iter=65,
        max_leaf_nodes=7,
        min_samples_leaf=120,
        early_stopping=False,
        random_state=42,
    )
    return model.fit(f[train], y[train]).predict_proba(f[~train])[:, 1]


def compare_timing(frame, train, cluster, links):
    y = frame.target.ge(0).to_numpy()
    core = pd.get_dummies(
        frame.assign(
            slot=frame.market + "/" + frame.side,
            session=frame.side + "/" + frame.weekday.astype(str),
        )[["slot", "session", "open_dp", "last", "short", "long"]],
        dtype=float,
    ).to_numpy()
    groups = {"drift": drift(frame), "cluster": cluster, "links": links}
    scores = {}
    for size in range(4):
        for combo in combinations(groups, size):
            scores["+".join(combo) or "base"] = tree(
                np.column_stack([core, *[groups[k] for k in combo]]), y, train
            )
    slow, slower, delayed = context(frame, 60)
    scores["all60"] = tree(
        np.column_stack([core, groups["drift"], slow, slower]), y, train
    )
    test = frame[~train]
    losses = {name: (p - y[~train]) ** 2 for name, p in scores.items()}
    for name, loss in losses.items():
        print(
            name,
            round(loss.mean(), 6),
            base.interval(test, loss - losses["base"]),
            round(scores[name].max(), 4),
        )
    print("earlier counts, N, observed, baseline")
    for group in (0, 1, 2):
        c = cluster[~train]
        keep = (c[:, 0] >= 4) & (np.minimum(c[:, 3], 2) == group)
        print(group, keep.sum(), y[~train][keep].mean(), scores["base"][keep].mean())
    return scores, delayed


def digit_hit(q, y):
    digit = (q @ base.MEMBER).argmax(axis=1)
    return (y >= 0) & (base.MEMBER[y, digit] > 0)


def metrics(q, y):
    valid = np.flatnonzero(y >= 0)
    loss = -np.log(q[valid, y[valid]])
    print(
        "log loss, contains, repeated, single, top30",
        round(loss.mean(), 6),
        digit_hit(q, y).sum(),
        *[
            np.sum((q[valid] @ np.eye(10)[idx]).argmax(axis=1) == idx[y[valid]])
            for idx in (R, S)
        ],
        base.hits(q, y, 30).sum(),
    )
    return loss


def compare_roles(frame, x, roles, train, delayed):
    y = frame.target.to_numpy()
    fit = train & (y >= 0)
    results = {}
    for name, extra in [
        ("base", roles[:, :, :0]),
        ("earlier", roles[:, :, :4]),
        ("open", roles[:, :, 4:]),
        ("both", roles),
        ("both60", delayed),
    ]:

        def design(mask, extra=extra):
            return np.concatenate([x[mask], extra[mask]], axis=2)

        w = base.fit_ranker(design(fit), y[fit])
        q = softmax(design(~train) @ w, axis=1)
        results[name] = q
        print(name, end=" ")
        metrics(q, y[~train])
        print(
            "digit change CI",
            base.interval(
                frame[~train],
                digit_hit(q, y[~train]).astype(int)
                - digit_hit(results["base"], y[~train]),
            ),
        )
    return results


def v3_scores(frame, rows):
    weights = json.loads(Path(v3.__file__).with_name("model-weights.json").read_text())
    if weights["features"] != v3.FEATURES:
        raise ValueError("V3 feature order changed")
    seq = defaultdict(v3.Seq)
    opened = {}
    for day, m, o, c in rows:
        seq[m, "open"].add(day, o)
        seq[m, "close"].add(day, c)
        opened[day, m] = o
    for s in seq.values():
        s.finalize()
    mask = (
        frame.market.isin(v3.APP_MARKETS) & (frame.date > weights["trainedThrough"])
    ).to_numpy()
    matched = frame[mask]
    scores = []
    for row in matched.itertuples():
        o = opened.get((row.date, row.market)) if row.side == "Close" else None
        f = v3.features(row.market, row.side.lower(), row.date, seq, o)
        scores.append(((f - weights["mean"]) / weights["std"]) @ weights["weights"])
    v = softmax(np.array(scores), axis=1)[:, [v3.DP_INDEX[p] for p in base.PANELS]]
    return mask, v


def compare_v3(frame, rows, models):
    mask, v = v3_scores(frame, rows)
    matched = frame[mask]
    y = matched.target.to_numpy()
    print("V3 matched", len(y), (y >= 0).sum())
    ref = metrics(v, y)
    for name, q in [
        ("base", models["base"][mask]),
        ("both", models["both"][mask]),
        ("blend", (v + models["both"][mask]) / 2),
    ]:
        print(name, end=" ")
        loss = metrics(q, y)
        print("vs V3", base.interval(matched[y >= 0], loss - ref))
        print(
            "digit vs V3",
            base.interval(matched, digit_hit(q, y).astype(int) - digit_hit(v, y)),
        )


def main():
    rows = base.load_rows()
    frame, x = base.features(rows)
    train = (frame.date < base.TEST).to_numpy()
    cluster, links, roles = context(frame)
    scores, delayed = compare_timing(frame, train, cluster, links)
    models = compare_roles(frame, x, roles, train, delayed)
    test = frame[~train].reset_index(drop=True)
    y = test.target.to_numpy()
    print(
        "quarter DP rates",
        test.target.ge(0).groupby(pd.to_datetime(test.date).dt.quarter).mean(),
    )
    for name in ("base", "cluster", "drift+cluster+links", "all60"):
        p = scores[name]
        for threshold in (0.30, 0.35, 0.40):
            keep = p >= threshold
            print(
                name,
                threshold,
                keep.sum(),
                (y[keep] >= 0).sum(),
                *[digit_hit(q, y)[keep].sum() for q in models.values()],
            )
    compare_v3(test, rows, models)


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
