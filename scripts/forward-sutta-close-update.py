"""Freeze the after-Open Close challenger when the full Open is verified."""

import argparse
import hashlib
import json
import runpy
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
UPDATE = runpy.run_path(str(HERE / "study-sutta-top5-close-update.py"))
FORWARD = runpy.run_path(str(HERE / "forward-sutta-top5.py"))
STUDY, LAGS = UPDATE["STUDY"], UPDATE["LAGS"]


def protocol() -> dict:
    sources = (Path(__file__), HERE / "study-sutta-top5-close-update.py",
               HERE / "study-sutta-top5-close-combination.py", HERE / "study-sutta-top5-draw-lags.py",
               HERE / "evaluate-sutta-top5.py")
    digest = hashlib.sha256()
    for source in sources:
        digest.update(source.read_text(encoding="utf-8").encode())
    return {"model": "equal_close_offsets_with_small_open_update", "algorithmSha256": digest.hexdigest()}


def forecasts(source: dict, excluded: frozenset[str] = frozenset()) -> list[dict]:
    entries = [entry for entry in source["forecasts"] if entry["market"] not in excluded]
    if not entries:
        return []
    charts = {
        market: np.array([(date.fromisoformat(day).toordinal(), FORWARD["sutta"](opened), FORWARD["sutta"](closed))
                          for day, opened, closed in rows if opened and closed])
        for market, rows in source["charts"].items()
    }
    pool = {market: history for market, history in charts.items() if market != "Supreme Night"}
    known = [{**entry, "actual": [FORWARD["sutta"](entry["openPanel"])]} for entry in entries]
    one = UPDATE["BLEND"]["one_draw_offsets"](entries, charts, pool)
    seven = LAGS["offset_ranks"](charts, entries, 2, pool=pool, lags=(7,))[7]
    scores = np.log((one + seven) / 2) + 0.10 * UPDATE["open_lift"](pool, known)
    result = []
    for entry, estimate in zip(entries, scores):
        digits = entry["rankings"]["close_known"]
        base = STUDY["ranked_scores"]([(digit, 0) for digit in digits])
        result.append({"market": entry["market"], "date": entry["date"], "channel": "close_known",
                       "cutoff": entry["cutoff"], "openPanel": entry["openPanel"], "evidence": entry.get("evidence"),
                       "baseline": digits[:5], "candidate": STUDY["top_five"](estimate, base)})
    return result


def register(target: str, output: Path, excluded: frozenset[str]) -> None:
    source = FORWARD["live_input"]("known", target)
    entries = forecasts(source, excluded)
    recorded = datetime.now(timezone.utc)
    eligible = [entry for entry in entries if recorded < datetime.fromisoformat(entry["cutoff"])]
    if not eligible:
        raise ValueError("No new chart-confirmed Open was available before the Close cutoff.")
    document = {"protocol": protocol(), "capturedAt": source["capturedAt"],
                "recordedAt": recorded.isoformat(), "forecasts": eligible, "skipped": source["skipped"]}
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(document, stream, indent=2)
        stream.write("\n")


def score(documents: list[dict], charts: dict) -> dict:
    frozen = documents[0]["protocol"]
    if frozen["model"] != protocol()["model"] or any(
        doc["protocol"] != frozen or any(row["channel"] != "close_known" for row in doc["forecasts"])
        for doc in documents
    ):
        raise ValueError("Expected after-Open forecasts from one frozen protocol.")
    result = FORWARD["score"]([{**document, "protocol": FORWARD["protocol"]()} for document in documents], charts)
    return {"protocol": frozen, "close_known": result["channels"]["close_known"], "exclusions": result["exclusions"]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    record = commands.add_parser("register")
    record.add_argument("date", type=date.fromisoformat)
    record.add_argument("output", type=Path)
    record.add_argument("--exclude-market", action="append", default=[])
    verify = commands.add_parser("score")
    verify.add_argument("registries", type=Path, nargs="+")
    args = parser.parse_args()
    if args.command == "register":
        register(args.date.isoformat(), args.output, frozenset(args.exclude_market))
    else:
        documents = [json.loads(path.read_text(encoding="utf-8")) for path in args.registries]
        print(json.dumps(score(documents, FORWARD["live_input"]("outcomes")["charts"]), indent=2))


if __name__ == "__main__":
    main()
