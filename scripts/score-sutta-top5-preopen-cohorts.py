"""Score frozen Sutta cohorts from a shared chart snapshot."""

import argparse
import hashlib
import json
import runpy
import subprocess
from datetime import date
from pathlib import Path


HERE = Path(__file__).resolve().parent
OPEN = runpy.run_path(str(HERE / "forward-sutta-open-blend.py"))
FORWARD = OPEN["FORWARD"]
AFTER_OPEN = runpy.run_path(str(HERE / "forward-sutta-close-update.py"))
DEFAULT_DATE = "2026-12-05"


def matched_after_open(first: list[dict], finalist: list[dict], charts: dict, target: str) -> dict:
    def indexed(documents: list[dict]) -> dict:
        rows = {}
        for document in documents:
            for row in document["forecasts"]:
                key = row["market"], row["date"]
                if row["date"] != target or row["channel"] != "close_known" or key in rows:
                    raise ValueError(f"Unexpected or duplicate after-Open forecast: {key}")
                rows[key] = row
        return rows

    original, updated = indexed(first), indexed(finalist)
    common = {key for key in original.keys() & updated.keys()
              if original[key]["openPanel"] == updated[key]["openPanel"]
              and set(original[key]["baseline"]) == set(updated[key]["baseline"])}
    unmatched = sorted((original.keys() | updated.keys()) - common)
    result = {"matched": len(common), "unmatched": unmatched}
    if not common:
        return result

    def select(documents: list[dict]) -> list[dict]:
        return [{**document, "forecasts": [
            row for row in document["forecasts"] if (row["market"], row["date"]) in common
        ]} for document in documents]

    earlier = FORWARD["score"](select(first), charts)
    later = AFTER_OPEN["score"](select(finalist), charts)
    result.update(first=earlier["channels"]["close_known"], finalist=later["close_known"],
                  exclusions=later["exclusions"], finalist_protocol=later["protocol"])
    return result


def comparison(directory: Path, snapshot: dict, target: str = DEFAULT_DATE) -> dict:
    registries = {
        "original": f"sutta-top5-forward-{target}-pre.json",
        "open_blend": f"sutta-top5-open-blend-forward-{target}.json",
        "close_blend": f"sutta-top5-close-blend-forward-{target}.json",
        "app_pool": f"sutta-top5-close-app-pool-forward-{target}.json",
    }
    documents = {name: json.loads((directory / file).read_text(encoding="utf-8"))
                 for name, file in registries.items()}
    for name, document in documents.items():
        forecasts = document["forecasts"]
        if not forecasts or any(row["date"] != target for row in forecasts):
            raise ValueError(f"Expected {target} forecasts in {name}.")
    charts = snapshot["charts"]
    paired_inputs = {name: documents[name] for name in ("app_pool", "close_blend")}
    result = subprocess.run(
        ["node", "-e", "const fs=require('node:fs'); "
         "const {score}=require(process.argv[1]); "
         "const v=JSON.parse(fs.readFileSync(0,'utf8')); "
         "console.log(JSON.stringify(score(v.app_pool,v.close_blend,v.charts)));",
         str(HERE / "forward-sutta-close-app-pool.cjs")],
        input=json.dumps({**paired_inputs, "charts": charts}), text=True, stdout=subprocess.PIPE, check=True,
    )
    report = {
        "date": target, "chart_captured_at": snapshot["capturedAt"], "registries": registries,
        "protocols": {name: document["protocol"] for name, document in documents.items()},
        "original": FORWARD["score"]([documents["original"]], charts),
        "open_blend": OPEN["score"]([documents["open_blend"]], charts),
        "close_blend": FORWARD["score"]([documents["close_blend"]], charts),
        "paired_close_pools": json.loads(result.stdout),
    }
    after_open_files = {
        name: sorted(directory.glob(f"{prefix}-{target}-known-*.json"))
        for name, prefix in (("first", "sutta-top5-forward"), ("finalist", "sutta-top5-close-update-forward"))
    }
    if any(after_open_files.values()):
        batches = {name: [json.loads(path.read_text(encoding="utf-8")) for path in paths]
                   for name, paths in after_open_files.items()}
        report["after_open"] = matched_after_open(batches["first"], batches["finalist"], charts, target)
        report["after_open"]["registries"] = {name: [path.name for path in paths]
                                             for name, paths in after_open_files.items()}
    return report


def series_totals(reports: list[dict]) -> dict:
    if not reports or len({report["date"] for report in reports}) != len(reports):
        raise ValueError("Expected one report per distinct draw date.")
    if len({report["chart_captured_at"] for report in reports}) != 1:
        raise ValueError("Draw dates must use a shared outcome capture.")
    if any(report["protocols"] != reports[0]["protocols"] for report in reports):
        raise ValueError("Pre-Open cohort protocols differ between dates.")
    after_open = [report["after_open"] for report in reports if report.get("after_open", {}).get("finalist")]
    if after_open and any(score["finalist_protocol"] != after_open[0]["finalist_protocol"] for score in after_open):
        raise ValueError("After-Open finalist protocols differ between dates.")

    def summarize(scores: list[dict]) -> dict:
        return {key: sum(score[key] for score in scores)
                for key in ("n", "pending", "baseline_hits", "candidate_hits", "wins", "losses")}

    close = [report["paired_close_pools"] for report in reports]
    return {
        "open": summarize([report["open_blend"]["open"] for report in reports]),
        "close_before_open": {key: sum(score[key] for score in close)
                              for key in ("compared", "pending", "v2Hits", "appPoolHits", "researchPoolHits")},
        "close_pool_unmatched": [key for score in close for key in score["unmatched"]],
        "close_after_open": summarize([score["finalist"] for score in after_open]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--date", type=date.fromisoformat, action="append",
                        help="Draw date in YYYY-MM-DD format. Repeat to report combined paired totals.")
    parser.add_argument("--snapshot", type=Path, help="Replay a saved outcomes capture without a network request")
    parser.add_argument("--save-snapshot", type=Path, help="Save the exact capture beside the score for reproduction")
    args = parser.parse_args()
    dates = [target.isoformat() for target in args.date] if args.date else [DEFAULT_DATE]
    if len(set(dates)) != len(dates):
        parser.error("Each draw date may appear only once.")
    if args.snapshot:
        snapshot = json.loads(args.snapshot.read_text(encoding="utf-8-sig"))
    else:
        snapshot = FORWARD["live_input"]("outcomes-partial")
    reports = [comparison(args.directory, snapshot, target) for target in sorted(dates)]
    report = reports[0] if len(reports) == 1 else {
        "chart_captured_at": snapshot["capturedAt"], "draw_dates": reports, "totals": series_totals(reports),
    }
    report["unavailable_charts"] = snapshot.get("unavailable", [])
    encoded = (json.dumps(snapshot, sort_keys=True, separators=(",", ":")) + "\n").encode()
    report["snapshot_sha256"] = hashlib.sha256(encoded).hexdigest()
    if args.save_snapshot:
        with args.save_snapshot.open("xb") as file:
            file.write(encoded)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
