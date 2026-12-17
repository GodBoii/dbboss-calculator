"""December-only expanding-window challenger for five-digit Sutta forecasts."""
import argparse
import json
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np

DIGITS = "0123456789"
PHASES = ("open", "close", "adjusted")
NIGHT = {"Sridevi Night", "Madhur Night", "Supreme Night", "Milan Night",
         "Rajdhani Night", "Kalyan Night", "Main Bazar"}
DAY = {"Sridevi", "Time Bazar", "Madhur Day", "Milan Day", "Rajdhani Day", "Supreme Day", "Kalyan"}
Draw = tuple[str, str]
Charts = dict[str, dict[str, Draw]]


def validate_date(day: str) -> None:
    if date.fromisoformat(day).isoformat() != day or not day.startswith("2026-12-"):
        raise ValueError(f"Expected a December 2026 date, got {day}")


def load_charts(path: Path) -> Charts:
    charts = json.loads(path.read_text(encoding="utf-8"))["charts"]
    result = {}
    for market in sorted(DAY | NIGHT):
        history = {}
        for day, op, cl in charts[market]:
            if not day.startswith("2026-12-"):
                continue
            validate_date(day)
            for panel in (op, cl):
                if len(panel) != 3 or sorted(panel, key="1234567890".index) != list(panel):
                    raise ValueError(f"Invalid panel {market} {day} {panel}")
            if day in history:
                raise ValueError(f"Duplicate draw {market} {day}")
            history[day] = (op, cl)
        result[market] = history
    return result


def digit(panel: str) -> int:
    return sum(map(int, panel)) % 10


def features(charts: Charts, market: str, day: str, phase: str) -> np.ndarray:
    side = int(phase != "open")
    dates = sorted(d for d in charts[market] if d < day)
    prior = [charts[market][d] for d in dates]
    pooled = [draw for history in charts.values() for d, draw in history.items() if d < day]
    early = [charts[m][day] for m in sorted(DAY) if day in charts[m]] if market in NIGHT else []
    columns = []

    def counts(values: list[int]) -> None:
        freq = np.bincount(values, minlength=10)
        columns.append((freq - freq.mean()) / max(1, np.sqrt(len(values) / 10)))

    for sample in (prior[-3:], prior, pooled, early):
        for index in (side, 1 - side):
            counts([digit(draw[index]) for draw in sample])
            counts([int(d) for draw in sample for d in sorted(set(draw[index]))])
    # Learn circular offsets shared by all markets, with a separate weight per lag.
    for lag in (1, 2, 7):
        for index in (side, 1 - side):
            ref = digit(prior[-lag][index]) if len(prior) >= lag else None
            for offset in range(10):
                counts([] if ref is None else [(ref + offset) % 10])
    if phase == "adjusted":
        op = charts[market][day][0]
        counts(list(map(int, op)))
        for offset in range(10):
            counts([(digit(op) + offset) % 10])
    return np.column_stack(columns)


def replace_one(order: str, scores: np.ndarray) -> str:
    # Protect the first three positions. Require a two percentage point margin.
    outgoing = min(order[3:5], key=lambda d: scores[int(d)])
    incoming = max(order[5:], key=lambda d: scores[int(d)])
    if scores[int(incoming)] - scores[int(outgoing)] <= 0.02:
        return order[:5]
    return order[:5].replace(outgoing, incoming)


def predict(charts: Charts, rows: list[dict[str, str]]) -> list[dict[str, str]]:
    batches = defaultdict(list)
    seen = set()
    for row in rows:
        day, market, phase = row["date"], row["market"], row["phase"]
        validate_date(day)
        key = day, market, phase
        if market not in charts or phase not in PHASES or key in seen:
            raise ValueError(f"Invalid or duplicate forecast {key}")
        seen.add(key)
        for name in ("v1", "v2", "before1", "before2"):
            if "".join(sorted(row[name])) != DIGITS:
                raise ValueError(f"Invalid ranking {name} {key}")
        batches[phase, day].append(row)

    output = []
    for phase in PHASES:
        gram = target = None
        for day in sorted(d for p, d in batches if p == phase):
            updates = []
            for row in sorted(batches[phase, day], key=lambda r: r["market"]):
                market = row["market"]
                x = features(charts, market, day, phase)
                if gram is None:
                    gram = 500 * np.eye(x.shape[1])
                    target = np.zeros(x.shape[1])
                scores = x @ np.linalg.solve(gram, target)
                draw = charts[market].get(day)
                actual = "" if draw is None else str(digit(draw[int(phase != "open")]))
                if actual:
                    updates.append((x, int(actual)))
                ranking = sorted(DIGITS, key=lambda d: (-scores[int(d)], d))
                output.append(dict(date=day, market=market, phase=phase, actual=actual,
                                   v1=row["v1"][:5], v2=row["v2"][:5],
                                   before1=row["before1"][:5], before2=row["before2"][:5],
                                   ridge="".join(ranking[:5]),
                                   shadow1=replace_one(row["v1"], scores),
                                   shadow2=replace_one(row["v2"], scores)))
            # No current-date outcomes enter the fit until the entire batch is forecast.
            for x, y in updates:
                gram += x.T @ x
                target += x[y] - x.mean(axis=0)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("charts", type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    rows = [json.loads(line) for path in args.replays for line in path.read_text(encoding="utf-8").splitlines()]
    for row in predict(load_charts(args.charts), rows):
        print(json.dumps(row))


if __name__ == "__main__":
    main()
