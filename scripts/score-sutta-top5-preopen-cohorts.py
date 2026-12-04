"""Score the December 5 pre-Open cohorts from one dated chart snapshot."""

import argparse
import hashlib
import json
import runpy
import subprocess
from pathlib import Path


HERE = Path(__file__).resolve().parent
OPEN = runpy.run_path(str(HERE / "forward-sutta-open-blend.py"))
FORWARD = OPEN["FORWARD"]
DATE = "2026-12-05"
REGISTRIES = {
    "original": f"sutta-top5-forward-{DATE}-pre.json",
    "open_blend": f"sutta-top5-open-blend-forward-{DATE}.json",
    "close_blend": f"sutta-top5-close-blend-forward-{DATE}.json",
    "app_pool": f"sutta-top5-close-app-pool-forward-{DATE}.json",
}


def comparison(directory: Path, snapshot: dict) -> dict:
    documents = {name: json.loads((directory / file).read_text(encoding="utf-8"))
                 for name, file in REGISTRIES.items()}
    for name, document in documents.items():
        forecasts = document["forecasts"]
        if not forecasts or any(row["date"] != DATE for row in forecasts):
            raise ValueError(f"Expected {DATE} forecasts in {name}.")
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
    return {
        "date": DATE, "chart_captured_at": snapshot["capturedAt"], "registries": REGISTRIES,
        "original": FORWARD["score"]([documents["original"]], charts),
        "open_blend": OPEN["score"]([documents["open_blend"]], charts),
        "close_blend": FORWARD["score"]([documents["close_blend"]], charts),
        "paired_close_pools": json.loads(result.stdout),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--snapshot", type=Path, help="Replay a saved outcomes capture without a network request")
    parser.add_argument("--save-snapshot", type=Path, help="Save the exact capture beside the score for reproduction")
    args = parser.parse_args()
    if args.snapshot:
        snapshot = json.loads(args.snapshot.read_text(encoding="utf-8-sig"))
    else:
        snapshot = FORWARD["live_input"]("outcomes")
    report = comparison(args.directory, snapshot)
    encoded = (json.dumps(snapshot, sort_keys=True, separators=(",", ":")) + "\n").encode()
    report["snapshot_sha256"] = hashlib.sha256(encoded).hexdigest()
    if args.save_snapshot:
        with args.save_snapshot.open("xb") as file:
            file.write(encoded)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
