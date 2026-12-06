"""Freeze four pre-Open research cohorts from a single verified chart capture."""

import argparse
import hashlib
import json
import runpy
import subprocess
from datetime import date, datetime, timedelta, timezone
from pathlib import Path


HERE = Path(__file__).resolve().parent
OPEN = runpy.run_path(str(HERE / "forward-sutta-open-blend.py"))
FORWARD = OPEN["FORWARD"]


def completed_schedule(rows: list[list[str]], through: str) -> bool:
    days = {date.fromisoformat(day): bool(opened and closed) for day, opened, closed in rows if day <= through}
    if not days:
        return False
    last = max(days)
    if not days[last]:
        return False
    end = date.fromisoformat(through)
    cursor = last + timedelta(days=1)
    # Match the app calendar's 84-day lookback and 30-draw minimum for a closed weekday.
    while cursor <= end:
        cutoff = cursor - timedelta(days=84)
        recent = [day for day in days if cutoff <= day < cursor]
        if len(recent) < 30 or any(day.weekday() == cursor.weekday() for day in recent):
            return False
        cursor += timedelta(days=1)
    return True


def capture_cohorts(target: str, completed_through: str) -> dict:
    source = FORWARD["live_input"]("pre", target, "--early-chart", "--native-open")
    have_close = {market for market, rows in source["charts"].items()
                  if completed_schedule(rows, completed_through)}
    source["forecasts"] = [row for row in source["forecasts"] if row["market"] in have_close]
    if not source["forecasts"]:
        raise ValueError(f"No eligible market has completed its expected chart draws through {completed_through}.")
    shared = {row["market"] for row in source["forecasts"]}
    original = FORWARD["registered_forecasts"](source)
    opened = OPEN["forecasts"](source)
    closed = FORWARD["blended_close_forecasts"](source)
    raw = subprocess.check_output(
        ["node", "-e", "const fs=require('node:fs'); const {registryFromSnapshot}=require(process.argv[1]);"
         "console.log(JSON.stringify(registryFromSnapshot(JSON.parse(fs.readFileSync(0,'utf8')),process.argv[2])));",
         str(HERE / "forward-sutta-close-app-pool.cjs"), target],
        input=json.dumps(source), text=True)
    app = json.loads(raw)
    v2 = {(row["market"], row["channel"]): row["baseline"] for row in original}
    recorded = datetime.now(timezone.utc)
    inputs = {market: hashlib.sha256(json.dumps([row for row in rows if row[0] < target],
                                                separators=(",", ":")).encode()).hexdigest()
              for market, rows in source["charts"].items()}
    batch = {}
    for prefix, suffix, protocol, rows in (
        ("sutta-top5-forward", "-pre", FORWARD["protocol"](), original),
        ("sutta-top5-open-blend-forward", "", OPEN["protocol"](), opened),
        ("sutta-top5-close-blend-forward", "", FORWARD["protocol"](True), closed),
        ("sutta-top5-close-app-pool-forward", "", app["protocol"], app["forecasts"]),
    ):
        if {row["market"] for row in rows} != shared:
            raise ValueError("A cohort did not retain the same market coverage.")
        keys = [(row["market"], row["channel"]) for row in rows]
        if len(set(keys)) != len(rows) or any(row["date"] != target for row in rows):
            raise ValueError("A cohort returned duplicate forecasts or a different draw date.")
        if any(row["baseline"] != v2.get(key) for key, row in zip(keys, rows)):
            raise ValueError("A cohort changed the shared V2 ranking.")
        if any(recorded >= datetime.fromisoformat(row["cutoff"]) for row in rows):
            raise ValueError("A forecast deadline elapsed before all cohorts were ready.")
        batch[f"{prefix}-{target}{suffix}.json"] = {
            "protocol": protocol, "recordedAt": recorded.isoformat(), "capturedAt": source["capturedAt"],
            "inputHashes": app["inputHashes"] if prefix == "sutta-top5-close-app-pool-forward" else inputs,
            "forecasts": rows, "skipped": {**source["skipped"], **{
                market: f"Missing an expected completed draw through {completed_through}"
                for market in source["charts"].keys() - have_close if market not in source["skipped"]}},
        }
    return batch


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=date.fromisoformat)
    parser.add_argument("completed_through", type=date.fromisoformat)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    if args.completed_through >= args.target:
        parser.error("The completed chart date must precede the target.")
    batch = capture_cohorts(args.target.isoformat(), args.completed_through.isoformat())
    paths = {args.directory / name: document for name, document in batch.items()}
    if any(file.exists() for file in paths):
        raise FileExistsError("A frozen registry already exists for the requested date.")
    for file, document in paths.items():
        with file.open("x", encoding="utf-8", newline="\n") as stream:
            json.dump(document, stream, indent=2)
            stream.write("\n")
        print(f"{file.name}: {len(document['forecasts'])} forecasts")


if __name__ == "__main__":
    main()
