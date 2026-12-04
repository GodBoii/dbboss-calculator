"""Register prospective Sutta rankings and compare their hits with V2."""

import argparse
import hashlib
import json
import runpy
import subprocess
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np


LIVE_INPUT = Path(__file__).with_name("sutta-top5-live-input.cjs")
STUDY_PATH = Path(__file__).with_name("evaluate-sutta-top5.py")
STUDY = runpy.run_path(str(STUDY_PATH))
COMBINATION_PATH = Path(__file__).with_name("study-sutta-top5-close-combination.py")
DRAW_LAGS_PATH = Path(__file__).with_name("study-sutta-top5-draw-lags.py")
POLICIES = {
    "open": "blend_weekday",
    "close_pre": "pooled_previous_delta",
    "close_known": "rank_blend_pooled_previous_delta_0.75",
}
BLEND_POLICIES = {"close_pre": "equal_one_and_seven_draw_offsets"}


def live_input(*args: str) -> dict:
    result = subprocess.run(["node", str(LIVE_INPUT), *args], capture_output=True, text=True, check=False)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "Live chart collector failed.")
    return json.loads(result.stdout)


def sutta(panel: str) -> int:
    return sum(map(int, panel)) % 10


def protocol(close_blend: bool = False) -> dict:
    if close_blend:
        sources = [STUDY_PATH, COMBINATION_PATH, DRAW_LAGS_PATH, Path(__file__)]
        digest = hashlib.sha256()
        for source in sources:
            digest.update(source.read_text(encoding="utf-8").encode())
        return {"version": 2, "policies": BLEND_POLICIES, "algorithmSha256": digest.hexdigest()}
    return {"version": 1, "policies": POLICIES,
            "algorithmSha256": hashlib.sha256(STUDY_PATH.read_text(encoding="utf-8").encode()).hexdigest()}


def registered_forecasts(source: dict) -> list[dict]:
    charts = {
        market: np.array([(date.fromisoformat(day).toordinal(), sutta(opened), sutta(closed))
                          for day, opened, closed in rows if opened and closed])
        for market, rows in source["charts"].items()
    }
    pool = {market: rows for market, rows in charts.items() if market != "Supreme Night"}
    pooled = np.concatenate(list(pool.values()))
    transitions = STUDY["pooled_transitions"](pool)
    registered = []
    for entry in source["forecasts"]:
        market = entry["market"]
        day = date.fromisoformat(entry["date"]).toordinal()
        local = charts[market]
        local = local[(local[:, 0] < day) & (local[:, 0] >= day - 730)]
        latest = pooled[(pooled[:, 0] < day) & (pooled[:, 0] >= day - 365)]
        prior = transitions[(transitions[:, 0] < day) & (transitions[:, 0] >= day - 730), 1:]
        for channel, digits in entry["rankings"].items():
            base = STUDY["ranked_scores"]([(digit, 0) for digit in digits])
            known = sutta(entry["openPanel"]) if channel == "close_known" else None
            candidates = STUDY["experts"](local, latest, prior, day, 1 if channel == "open" else 2, known)
            offsets = candidates["pooled_previous_delta"]
            if channel == "open":
                candidate = 0.5 * base + 0.5 * candidates["weekday"]
            elif channel == "close_pre":
                candidate = offsets
            elif channel == "close_known":
                candidate = STUDY["rank_blend"](base, offsets, 0.75)
            else:
                raise ValueError(f"Unknown forecast channel {channel}")
            registered.append({
                "market": market, "date": entry["date"], "channel": channel,
                "cutoff": entry["cutoff"], "openPanel": entry["openPanel"],
                "baseline": digits[:5], "candidate": STUDY["top_five"](candidate, base),
            })
    return registered


def blended_close_forecasts(source: dict) -> list[dict]:
    if not source["forecasts"]:
        return []
    combination = runpy.run_path(str(COMBINATION_PATH))
    charts = {
        market: np.array([(date.fromisoformat(day).toordinal(), sutta(opened), sutta(closed))
                          for day, opened, closed in rows if opened and closed])
        for market, rows in source["charts"].items()
    }
    pool = {market: history for market, history in charts.items() if market != "Supreme Night"}
    entries = source["forecasts"]
    one = combination["one_draw_offsets"](entries, charts, pool)
    seven = combination["LAGS"]["offset_ranks"](charts, entries, 2, pool=pool, lags=(7,))[7]
    forecasts = []
    for entry, offset in zip(entries, (one + seven) / 2):
        digits = entry["rankings"]["close_pre"]
        before = STUDY["ranked_scores"]([(digit, 0) for digit in digits])
        forecasts.append({
            "market": entry["market"], "date": entry["date"], "channel": "close_pre",
            "cutoff": entry["cutoff"], "openPanel": None, "evidence": entry.get("evidence"),
            "baseline": digits[:5], "candidate": STUDY["top_five"](offset, before),
        })
    return forecasts


def register(phase: str, target: str, output: Path, excluded_markets: frozenset[str] = frozenset(),
             close_blend: bool = False) -> None:
    if close_blend and phase != "pre":
        raise ValueError("The Close blend is frozen for forecasts before Open.")
    source = live_input(phase, target, *(["--early-chart"] if close_blend else []))
    forecasts = blended_close_forecasts(source) if close_blend else registered_forecasts(source)
    recorded_at = datetime.now(timezone.utc)
    eligible = [row for row in forecasts if row["market"] not in excluded_markets
                and recorded_at < datetime.fromisoformat(row["cutoff"])]
    if not eligible:
        raise ValueError(f"No eligible forecast for {target}. {source['skipped']}")
    document = {"protocol": protocol(close_blend), "capturedAt": source["capturedAt"],
                "recordedAt": recorded_at.isoformat(),
                "inputHashes": {
                    name: hashlib.sha256(json.dumps(
                        [row for row in rows if row[0] < target], separators=(",", ":")
                    ).encode()).hexdigest()
                    for name, rows in source["charts"].items()
                },
                "forecasts": eligible, "skipped": source["skipped"]}
    with output.open("x", encoding="utf-8", newline="\n") as file:
        json.dump(document, file, indent=2)
        file.write("\n")
    print(f"Registered {len(eligible)} forecasts in {output}")


def score(registries: list[dict], charts: dict) -> dict:
    outcomes = {(market, day): (opened, closed) for market, rows in charts.items()
                for day, opened, closed in rows}
    scored = defaultdict(lambda: defaultdict(list))
    pending = defaultdict(int)
    exclusions = []
    seen = set()
    frozen_protocol = registries[0]["protocol"]
    policies = {1: POLICIES, 2: BLEND_POLICIES}.get(frozen_protocol["version"])
    for registry in registries:
        if registry["protocol"] != frozen_protocol or policies is None or frozen_protocol["policies"] != policies:
            raise ValueError("Registry protocol differs from the frozen rules.")
        captured = datetime.fromisoformat(registry["capturedAt"])
        recorded = datetime.fromisoformat(registry["recordedAt"])
        for row in registry["forecasts"]:
            market, day, channel = row["market"], row["date"], row["channel"]
            if channel not in policies:
                raise ValueError(f"Unexpected channel for the registry protocol: {channel}")
            key = market, day, channel
            if key in seen or not captured <= recorded < datetime.fromisoformat(row["cutoff"]):
                raise ValueError(f"Forecast duplicated or outside its cutoff: {key}")
            seen.add(key)
            for field in ("baseline", "candidate"):
                picks = row[field]
                if len(picks) != 5 or len(set(picks)) != 5 or not set(picks) <= set(range(10)):
                    raise ValueError(f"Invalid five-pick forecast: {key}")
            opened, closed = outcomes.get((market, day), ("", ""))
            actual = opened if channel == "open" else closed
            if not actual:
                pending[channel] += 1
                continue
            if channel == "close_known" and row["openPanel"] != opened:
                exclusions.append({"market": market, "date": day, "reason": "Open panel differs from registration"})
                continue
            digit = sutta(actual)
            scored[channel][market].append((day, int(digit in row["baseline"]), int(digit in row["candidate"])))

    def summary(rows: list[tuple[str, int, int]]) -> dict:
        weekly = defaultdict(lambda: (0, 0))
        for day, baseline, candidate in rows:
            week = (date.fromisoformat(day).toordinal() - 1) // 7
            gain, n = weekly[week]
            weekly[week] = gain + candidate - baseline, n + 1
        return {
            "n": len(rows), "baseline_hits": sum(b for _, b, _ in rows),
            "candidate_hits": sum(c for _, _, c in rows),
            "wins": sum(c > b for _, b, c in rows), "losses": sum(c < b for _, b, c in rows),
            "paired_week_interval_pp": STUDY["interval"](weekly),
        }

    return {"channels": {channel: {
        **summary([row for rows in scored[channel].values() for row in rows]),
        "pending": pending[channel],
        "markets": {market: summary(rows) for market, rows in scored[channel].items()},
    } for channel in policies}, "exclusions": exclusions}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="command", required=True)
    record = subcommands.add_parser("register")
    record.add_argument("phase", choices=["pre", "known"])
    record.add_argument("date", type=date.fromisoformat)
    record.add_argument("output", type=Path)
    record.add_argument("--exclude-market", action="append", default=[])
    record.add_argument("--close-blend", action="store_true")
    verify = subcommands.add_parser("score")
    verify.add_argument("registries", type=Path, nargs="+")
    args = parser.parse_args()
    if args.command == "register":
        register(args.phase, args.date.isoformat(), args.output, frozenset(args.exclude_market), args.close_blend)
    else:
        documents = [json.loads(file.read_text(encoding="utf-8")) for file in args.registries]
        print(json.dumps(score(documents, live_input("outcomes")["charts"]), indent=2))


if __name__ == "__main__":
    main()
