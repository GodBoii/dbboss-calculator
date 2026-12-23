"""Fixed 33.0% displayed Close filter after a declared DP Open, 2024 and 2025."""

import argparse
import csv
import gzip
import json
import math
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

from close_interactions import FIT, archive, fit, sunday_counts
from fit_calendar import ledger
from scipy.special import expit, logit
from scipy.stats import beta
from selective_features import dp


def targets(pairs):
    prior = Counter()
    expected = {}
    for key, pair in sorted(pairs.items()):
        day, market = key
        if "2024-01-01" <= day < "2026-01-01" and prior[market] >= 180 and dp(pair[0]):
            expected[key] = pair
        prior[market] += 1
    return expected


def adjusted(p, effect, day, pool):
    # Only DP Opens reach this comparison. Match the 1.0.85 after-Open formula.
    q = expit(logit(p) + 0.5 * effect * 0.75)
    if day.weekday() == 6:
        seen = [
            hit
            for lag in range(7, 366, 7)
            for kind, hit in pool.get((day - timedelta(days=lag)).isoformat(), [])
            if kind == 2
        ]
        q = (160 * q + sum(seen)) / (160 + len(seen))
    return q


def display(p):
    assert 0 <= p <= 1
    return math.floor(1000 * p + 0.5)


def score(pairs, forecasts):
    fixed = json.loads(FIT.read_text())
    pool = sunday_counts(pairs)
    past = {year: fit(pairs, year) for year in (2024, 2025)}
    for key, row in sorted(forecasts.items()):
        iso, m = key
        day = date.fromisoformat(iso)
        p = row["production"][2]
        assert dp(row["open"])
        yield {
            "date": iso,
            "market": m,
            "close_dp": int(dp(row["close"])),
            "app": display(p),
            "refit": display(adjusted(p, past[day.year][m], day, pool)),
            "fixed": display(adjusted(p, fixed[m], day, pool)),
        }


def stats(rows):
    n = len(rows)
    hits = sum(r["close_dp"] for r in rows)
    if n == 0:
        return [0, 0, "", "", ""]
    return [
        hits,
        n,
        f"{100 * hits / n:.1f}",
        f"{100 * beta.ppf(0.025, hits, n - hits + 1):.1f}" if hits else "0",
        f"{100 * beta.ppf(0.975, hits + 1, n - hits):.1f}" if hits < n else "100",
    ]


def report(rows, markets, path):
    with path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(
            [
                "period",
                "market",
                "method",
                "hits",
                "calls",
                "precision_pct",
                "lower95_pct",
                "upper95_pct",
            ]
        )
        for year in ("2024", "2025", ""):
            period = [r for r in rows if r["date"].startswith(year)]
            for market in ["All", "Other markets", *markets]:
                subset = [
                    r
                    for r in period
                    if market == "All"
                    or r["market"] == market
                    or (market == "Other markets" and r["market"] != "Milan Day")
                ]
                for method in ("all_dp_opens", "app", "refit", "fixed"):
                    chosen = [
                        r
                        for r in subset
                        if method == "all_dp_opens" or r[method] >= 330
                    ]
                    writer.writerow(
                        [year or "Combined", market, method, *stats(chosen)]
                    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("history", type=Path)
    parser.add_argument("replays", nargs="*")
    parser.add_argument(
        "--charts",
        type=Path,
        help="Export replay input including the full 28-month lookback",
    )
    parser.add_argument(
        "--calls",
        type=Path,
        help="Optional local ledger with displayed percents for qualifying calls",
    )
    args = parser.parse_args()
    pairs = archive(args.history)
    if args.charts:
        charts = defaultdict(list)
        for (iso, market), (op, cl) in pairs.items():
            if "2021-09-01" <= iso < "2026-01-01":
                charts[market].append([iso, op, cl])
        with gzip.open(args.charts, "wt") as file:
            json.dump({"charts": charts}, file)
    if not args.replays:
        if args.charts and not args.calls:
            raise SystemExit(0)
        parser.error("Supply replay files or --charts")
    forecasts = ledger(args.replays, targets(pairs))
    rows = list(score(pairs, forecasts))
    report(
        rows,
        sorted({m for _, m in pairs}),
        Path(__file__).with_name("dp33_markets.csv"),
    )
    if args.calls:
        with args.calls.open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            for row in rows:
                if max(row["app"], row["refit"], row["fixed"]) >= 330:
                    writer.writerow(
                        {
                            **row,
                            **{
                                k: f"{row[k] / 10:.1f}"
                                for k in ("app", "refit", "fixed")
                            },
                        }
                    )
