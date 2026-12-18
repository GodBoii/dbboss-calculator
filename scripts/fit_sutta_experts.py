"""Generate date-bounded expert score checkpoints from the pre-update ranking ledger."""
import json
from collections import Counter
from pathlib import Path

from check_sutta_december_experts import COLUMNS, SNAPSHOT
from sutta_december_experts import experts
from sutta_december_shadow import DIGITS, PHASES, digit, load_charts


def fit(path: Path) -> dict[str, list[list[int]]]:
    charts = load_charts(path)
    rows = [dict(zip(COLUMNS, r, strict=True)) for r in json.loads(path.read_text())["rankings"]]
    checkpoints = {}
    for phase in PHASES:
        for version in ("v1", "v2"):
            updates = {}
            for row in rows:
                m, d = row["market"], row["date"]
                if phase != row["phase"] or d not in charts[m]:
                    continue
                y = str(digit(charts[m][d][int(phase != "open")]))
                base = row[version][:5]
                tie = base + "".join(k for k in DIGITS if k not in base)
                choices = experts(charts, m, d, phase, tie)
                batch = updates.setdefault(d, Counter())
                # The complement has exactly the opposite centered reward.
                for name, picks in choices.items():
                    if not name.endswith("_reverse"):
                        batch[name] += 1 if y in picks else -1
            scores = Counter()
            series = []
            for day in sorted(updates):
                scores.update(updates[day])
                series.append([int(day.replace("-", "")), *scores.values()])
            checkpoints[version + phase] = series
    return checkpoints


if __name__ == "__main__":
    output = Path(__file__).resolve().parents[1] / "src/lib/sutta-model/expert-fit.json"
    output.write_text(json.dumps(fit(SNAPSHOT), separators=(",", ":")) + "\n", encoding="utf-8")
