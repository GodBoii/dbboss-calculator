"""Reproduce the December 18 cohort and check same-day market specificity."""
import json
from pathlib import Path

import numpy as np

from sutta_december_experts import walk
from sutta_december_shadow import load_charts, predict

REPORTS = Path(__file__).resolve().parents[1] / "backtest_reports"
SNAPSHOT = REPORTS / "2026-12-18-sutta-input.json"
COLUMNS = ("date", "market", "phase", "v1", "v2", "before1", "before2")
POLICIES = ("v1", "v2", "shadow1", "shadow2", "hedge1", "hedge2", "guard1", "guard2")
Rows = list[dict[str, str]]


def replay() -> Rows:
    rankings = json.loads(SNAPSHOT.read_text(encoding="utf-8"))["rankings"]
    inputs = [dict(zip(COLUMNS, row, strict=True)) for row in rankings]
    charts = load_charts(SNAPSHOT)
    return walk(charts, predict(charts, inputs))


def check_ledgers(rows: Rows) -> None:
    for date, suffix, expected in (("2026-12-17", "night", 14), ("2026-12-18", "pre", 28)):
        path = REPORTS / f"{date}-sutta-{suffix}.jsonl"
        ledger = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
        keys = {(r["market"], r["phase"]) for r in ledger}
        if len(keys) != expected or len(ledger) != expected:
            raise ValueError(f"Incomplete ledger {path}")
        lookup = {(r["market"], r["phase"]): r for r in rows if r["date"] == date}
        for frozen in ledger:
            row = lookup[frozen["market"], frozen["phase"]]
            if frozen["actual"] or any(row[k] != v for k, v in frozen.items() if k != "actual"):
                raise ValueError(f"Forecast mismatch {frozen}")


def shuffle_control(rows: Rows, trials: int = 50_000) -> tuple[int, int]:
    """Keep the day's frequencies and predictions fixed. Shuffle only market assignments."""
    rng = np.random.default_rng(20261218)
    simulated = np.zeros(trials, dtype=int)
    observed = 0
    for day in ("2026-12-16", "2026-12-17"):
        batch = [r for r in rows if r["phase"] == "close" and r["date"] == day]
        if len(batch) != 14 or any(not r["actual"] for r in batch):
            raise ValueError(f"Missing Close results for {day}")
        difference = np.array([[int(t["actual"] in r["hedge2"]) - int(t["actual"] in r["v2"])
                                for t in batch] for r in batch])
        index = np.arange(len(batch))
        permutations = rng.permuted(np.tile(index, (trials, 1)), axis=1)
        simulated += difference[index, permutations].sum(axis=1)
        observed += int(np.trace(difference))
    return observed, int(np.count_nonzero(simulated >= observed))


def main() -> None:
    rows = replay()
    check_ledgers(rows)
    print("Dec range, phase, draws,", ", ".join(POLICIES))
    for start, end in ((1, 7), (8, 15), (16, 16), (17, 17), (16, 17)):
        for phase in ("open", "close", "adjusted", "pre"):
            batch = [r for r in rows if start <= int(r["date"][-2:]) <= end
                     and (phase == r["phase"] or phase == "pre" and r["phase"] != "adjusted")]
            print(f"{start}-{end}", phase, len(batch),
                  *(sum(r["actual"] in r[k] for r in batch) for k in POLICIES))
    observed, count = shuffle_control(rows)
    print(f"V2 Close gain {observed}, equaled or exceeded in {count}/50000 within-date shuffles")


if __name__ == "__main__":
    main()
