"""Past-only inputs for the selective DP comparison. Rows are completed chart pairs."""

import json
import subprocess
from collections import defaultdict
from datetime import date, timedelta

STAGES = ("Open", "Before", "After")


def schedule():
    code = """
    require('./research/dp_panel_v3/ts-loader.cjs')
    const {MARKET_TIMINGS, RESULT_CHECK_TIMINGS} = require('./src/lib/market-schedule.ts')
    console.log(JSON.stringify([MARKET_TIMINGS, RESULT_CHECK_TIMINGS]))
    """
    first, second = json.loads(subprocess.check_output(["node", "-e", code], text=True))
    return {
        m: [
            (min(a[k], second[m][k]), max(a[k], second[m][k]))
            for k in ("openMinutes", "closeMinutes")
        ]
        for m, a in first.items()
    }


def dp(panel):
    return len(set(panel)) == 2


def shape(panel):
    digits = list(map(int, panel))
    return {
        "kind": {1: "TP", 2: "DP", 3: "SP"}[len(set(panel))],
        "sutta": sum(digits) % 10,
        "zero": int(0 in digits),
        "odd": sum(d % 2 for d in digits),
        "spread": (max(digits) - min(digits)) // 3,
        "consecutive": int(any(abs(a - b) == 1 for a in digits for b in digits)),
    }


def activity(panels):
    if not panels:
        return "none"
    count = sum(map(dp, panels))
    if not count:
        return "zero"
    return (
        "under 1/4"
        if count * 4 < len(panels)
        else "1/4 to <1/2"
        if count * 2 < len(panels)
        else "at least 1/2"
    )


def past_features(history, day):
    last = history[-1][1]
    values = {
        "weekday": day.strftime("%a"),
        "early week": int(day.weekday() < 3),
        "month third": min(3, 1 + (day.day - 1) // 10),
        "month": day.month,
        "break": int((day - history[-1][0]).days > 1),
        "last shared digits": len(set(last[0]) & set(last[1])),
    }
    for side, label in enumerate(("O", "C")):
        panels = [pair[side] for _, pair in history[-30:]]
        for k, v in shape(panels[-1]).items():
            values[f"last {label} {k}"] = v
        for lag in [2, 3, 5, 7]:
            values[f"{label} lag {lag} DP"] = int(dp(panels[-lag]))
        for lag in [7, 28]:
            matches = [
                pair[side]
                for d, pair in history[-lag:]
                if d == day - timedelta(days=lag)
            ]
            values[f"{label} {lag} days ago"] = (
                int(dp(matches[0])) if matches else "absent"
            )
        gap = next((i for i, p in enumerate(reversed(panels)) if dp(p)), 30)
        values[f"{label} gap"] = str(gap) if gap <= 3 else "4-7" if gap < 8 else "8+"
        for n in (5, 15, 30):
            values[f"{label} last {n}"] = activity(panels[-n:])
        values[f"{label} overlap"] = len(set(panels[-1]) & set(panels[-2]))
    return values


def peer_features(events, market, cutoff):
    known = sorted(e for e in events if e[0] + 45 <= cutoff and e[1] != market)
    values = {}
    for side, label in [(None, "both"), (0, "O"), (1, "C")]:
        panels = [p for _, _, s, p in known if side is None or s == side]
        values[f"earlier {label}"] = activity(panels)
        values[f"latest {label} DP"] = int(dp(panels[-1])) if panels else "none"
    for t, m, s, p in known:
        values[f"earlier {m} {'OC'[s]}"] = shape(p)["kind"]
    return values


def samples(pairs, timings):
    by_date = defaultdict(dict)
    for (d, m), pair in pairs.items():
        by_date[date.fromisoformat(d)][m] = pair
    history = defaultdict(list)
    for day in sorted(by_date):
        today = by_date[day]
        if day.year >= 2023:
            prior = by_date.get(day - timedelta(days=1), {})
            events = [
                (timings[m][i][1], m, i, p)
                for m, pair in today.items()
                for i, p in enumerate(pair)
            ]
            for m, pair in sorted(today.items()):
                h = history[m]
                if len(h) < 180:
                    continue
                base = past_features(h, day)
                base["market"] = m
                base["night"] = int(timings[m][0][0] >= 18 * 60)
                for side in range(2):
                    base[f"yesterday peers {'OC'[side]}"] = activity(
                        [r[side] for name, r in prior.items() if m != name]
                    )
                opened = {f"declared {k}": v for k, v in shape(pair[0]).items()}
                for i, p in enumerate(h[-1][1]):
                    opened[f"declared overlap {'OC'[i]}"] = len(set(pair[0]) & set(p))
                peers = [peer_features(events, m, t[0]) for t in timings[m]]
                yield day, m, pair, base, opened, peers
        for m, pair in today.items():
            history[m].append((day, pair))


def inputs(rows, stage, timed):
    for _, _, _, base, opened, peers in rows:
        values = base.copy()
        if stage == "After":
            values.update(opened)
        if timed:
            values.update(peers[int(stage == "After")])
        yield {key: str(val) for key, val in values.items()}
