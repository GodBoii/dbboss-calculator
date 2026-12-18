"""Freeze pre-day predictions and score them only against separate outcomes."""

import argparse
import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import softmax
from threadpoolctl import threadpool_limits

from research.dp_joint_v2.experiment import TIMES, base, tree, v3_scores

IST = timezone(timedelta(hours=5, minutes=30))
KEY = ["date", "market", "side"]


def forecast(start):
    rows = base.load_rows()
    if rows[-1][0] >= start.isoformat():
        raise ValueError("Snapshot overlaps forecast")
    # Each horizon sees exactly the same completed history. Blank query rows
    # never enter fitting or the next day's history.
    future = []
    inputs = []
    for offset in range(7):
        d = (start + timedelta(days=offset)).isoformat()
        frame, x = base.features(rows + [(d, m, "", "") for m in TIMES])
        query = frame.date.eq(d).to_numpy()
        future.append(frame[query])
        inputs.append(x[query])
        if offset == 0:
            train = (frame.date < base.TEST).to_numpy()
            past = frame[train]
            valid = train & frame.target.ge(0).to_numpy()
            # Drop today's Open overlap, unknown at forecast time.
            cols = [*range(8), 11, 12, 13]
            weights = base.fit_ranker(
                x[valid][:, :, cols], frame.target.to_numpy()[valid]
            )
        del x
    planned = pd.concat(future, ignore_index=True)
    combined = pd.concat([past, planned], ignore_index=True)
    f = pd.get_dummies(
        combined.assign(
            slot=combined.market + "/" + combined.side,
            session=combined.side + "/" + combined.weekday.astype(str),
        )[["slot", "session", "last", "short", "long"]],
        dtype=float,
    )
    p = tree(
        f.to_numpy(),
        combined.target.ge(0).to_numpy(),
        np.arange(len(combined)) < len(past),
    )
    q = softmax(np.concatenate(inputs)[:, :, cols] @ weights, axis=1)
    mask, v = v3_scores(planned, rows)
    out = planned[KEY].copy()
    out["p_dp"] = p
    out["digit"] = (q @ base.MEMBER).argmax(axis=1)
    out["p_joint"] = p * (q @ base.MEMBER).max(axis=1)
    out["v3_digit"] = pd.Series(pd.NA, index=out.index, dtype="Int64")
    out.loc[mask, "v3_digit"] = (v @ base.MEMBER).argmax(axis=1)
    return out


def freeze(path):
    now = datetime.now(IST)
    start = now.date() + timedelta(days=int(now.hour >= 10))
    out = forecast(start)
    created = datetime.now(IST)
    if created.date() > start or (created.date() == start and created.hour >= 11):
        raise RuntimeError("Forecast window closed during fitting")
    out["issued_ist"] = created.isoformat()
    out.to_csv(path, index=False, mode="x", float_format="%.9f", lineterminator="\n")
    print(len(out), path, hashlib.sha256(path.read_bytes()).hexdigest())


def score(planned, charts):
    records = []
    for market, days in charts.items():
        for d, o, c in days:
            for side, panel in (("Open", o), ("Close", c)):
                if panel is None or panel == "":
                    continue
                if (
                    not isinstance(panel, str)
                    or len(panel) != 3
                    or not set(panel) <= set(base.DIGITS)
                ):
                    raise ValueError((d, market, side, panel))
                records.append((d, market, side, panel))
    actual = pd.DataFrame(records, columns=KEY + ["panel"])
    matched = planned.merge(actual, on=KEY, validate="one_to_one")
    y = matched.panel.map(lambda p: len(set(p)) == 2).astype(bool)

    def correct(col):
        return (
            np.array(
                [
                    pd.notna(d) and str(int(d)) in p
                    for d, p in zip(matched[col], matched.panel)
                ],
                dtype=bool,
            )
            & y.to_numpy()
        )

    hit = correct("digit")
    common = matched.v3_digit.notna().to_numpy()
    return {
        "recorded": len(matched),
        "unmatched": len(planned) - len(matched),
        "dp": int(y.sum()),
        "digit_hits": int(hit.sum()),
        "matched_v3_sessions": int(common.sum()),
        "matched_model_hits": int(hit[common].sum()),
        "v3_hits": int(correct("v3_digit").sum()),
        "brier": float(((matched.p_dp - y) ** 2).mean()) if len(y) else None,
        "joint_brier": float(((matched.p_joint - hit) ** 2).mean()) if len(y) else None,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", type=Path)
    parser.add_argument(
        "--charts", type=Path, help="Grade instead of issuing forecasts"
    )
    parser.add_argument("--sha256")
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        if args.charts:
            if hashlib.sha256(args.ledger.read_bytes()).hexdigest() != args.sha256:
                parser.error("Supply the original ledger hash with --sha256")
            print(
                score(
                    pd.read_csv(args.ledger),
                    json.loads(args.charts.read_text(encoding="utf-8-sig"))["charts"],
                )
            )
        else:
            freeze(args.ledger)
