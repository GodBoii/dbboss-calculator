"""Freeze the four-model Open challenger and score it on later outcomes."""

import argparse
import hashlib
import json
import runpy
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np


HERE = Path(__file__).parent
OPEN = runpy.run_path(str(HERE / "study-sutta-top5-open-combination.py"))
FORWARD = runpy.run_path(str(HERE / "forward-sutta-top5.py"))
STUDY, LAGS = OPEN["STUDY"], OPEN["LAGS"]


def forecasts(source: dict) -> list[dict]:
    entries = source["forecasts"]
    if not entries:
        return []
    charts = {market: np.array([(date.fromisoformat(day).toordinal(), FORWARD["sutta"](opened),
                                FORWARD["sutta"](closed)) for day, opened, closed in rows if opened and closed])
              for market, rows in source["charts"].items()}
    pool = {market: history for market, history in charts.items() if market != "Supreme Night"}
    weekday = OPEN["weekday_scores"](charts, entries)
    offsets = LAGS["offset_ranks"](charts, entries, 1, pool=pool)
    lag = np.average(list(offsets.values()), axis=0, weights=LAGS["MIXTURE_WEIGHTS"])
    result = []
    for entry, weekday_scores, lag_scores in zip(entries, weekday, lag):
        order = entry["rankings"]["open"]
        base = STUDY["ranked_scores"]([(digit, 0) for digit in order])
        native = STUDY["ranked_scores"]([(digit, 0) for digit in entry["nativeOpen"]])
        weekday_rank = STUDY["rank_blend"](base, weekday_scores, 1)
        lag_rank = STUDY["rank_blend"](base, lag_scores, 1)
        candidate = STUDY["top_five"]((base + native + lag_rank + weekday_rank) / 4, base)
        result.append({"market": entry["market"], "date": entry["date"], "channel": "open",
                       "cutoff": entry["cutoff"], "evidence": entry.get("evidence"),
                       "baseline": order[:5], "candidate": candidate})
    return result


def protocol() -> dict:
    files = (Path(__file__), HERE / "study-sutta-top5-open-combination.py",
             HERE / "study-sutta-top5-draw-lags.py", HERE / "evaluate-sutta-top5.py")
    digest = hashlib.sha256()
    for file in files:
        digest.update(file.read_text(encoding="utf-8").encode())
    return {"model": "equal_v2_native_weekday_and_draw_offsets", "algorithmSha256": digest.hexdigest()}


def register(target: str, output: Path) -> None:
    source = FORWARD["live_input"]("pre", target, "--early-chart", "--native-open")
    entries = forecasts(source)
    recorded = datetime.now(timezone.utc)
    eligible = [entry for entry in entries if recorded < datetime.fromisoformat(entry["cutoff"])]
    if not eligible:
        raise ValueError("No verified pre-Open forecasts were available before their deadline.")
    document = {"protocol": protocol(), "capturedAt": source["capturedAt"],
                "recordedAt": recorded.isoformat(), "forecasts": eligible, "skipped": source["skipped"],
                "inputHashes": {
                    market: hashlib.sha256(json.dumps([row for row in rows if row[0] < target],
                                                      separators=(",", ":")).encode()).hexdigest()
                    for market, rows in source["charts"].items()}}
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(document, stream, indent=2)
        stream.write("\n")
    print(f"Registered {len(eligible)} Open blend forecasts.")


def score(documents: list[dict], charts: dict) -> dict:
    frozen = documents[0]["protocol"]
    if frozen["model"] != protocol()["model"] or any(
        document["protocol"] != frozen or any(row["channel"] != "open" for row in document["forecasts"])
        for document in documents
    ):
        raise ValueError("Expected only Open forecasts from one frozen protocol.")
    # Reuse the paired scoring and timestamp validation after checking the study identity.
    rows = [{**document, "protocol": FORWARD["protocol"]()} for document in documents]
    scored = FORWARD["score"](rows, charts)
    return {"protocol": frozen, "open": scored["channels"]["open"]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    record = commands.add_parser("register")
    record.add_argument("date", type=date.fromisoformat)
    record.add_argument("output", type=Path)
    verify = commands.add_parser("score")
    verify.add_argument("registries", type=Path, nargs="+")
    args = parser.parse_args()
    if args.command == "register":
        register(args.date.isoformat(), args.output)
    else:
        documents = [json.loads(file.read_text(encoding="utf-8")) for file in args.registries]
        print(json.dumps(score(documents, FORWARD["live_input"]("outcomes")["charts"]), indent=2))


if __name__ == "__main__":
    main()
