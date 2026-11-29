"""Plot period-by-period lift for the frozen longer-history finalists."""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    directory = args.directory
    load = lambda filename: json.loads((directory / filename).read_text(encoding="utf-8"))
    long = load("long-history-results.json")
    hierarchy = load("hierarchical-one-digit-results.json")
    calibrated = load("calibrated-one-digit-results.json")
    rules = [
        ("500-draw frequency blend", long["metrics"][long["selected"]]),
        ("Same-weekday frequency", hierarchy["pooled finalist"]),
        ("Separate Open and Close rules", hierarchy["side finalists"]),
        ("V2 probability recalibration", calibrated),
    ]
    fig, (ax, intervals) = plt.subplots(1, 2, figsize=(12, 5.1), layout="constrained",
                                        gridspec_kw={"width_ratios": [1.35, 1]})
    x = np.arange(3)
    names = ["Jan–early Jul\n2,670 panels", "Jul–Nov\n2,056 panels", "Nov subset\n318 panels"]
    colors = ["#186d64", "#466cae", "#9c611d", "#765691"]
    for index, ((label, method), color) in enumerate(zip(rules, colors, strict=True)):
        lift = [method[key]["delta_pp"] for key in ("early check", "recent check", "november")]
        ax.bar(x + (index - 1.5) * .18, lift, .16, label=label, color=color)
        score = method["all checks"]["delta_pp"]
        low, high = method["all checks"]["weekly_CI95"]
        intervals.errorbar(score, index, xerr=[[score - low], [high - score]],
                           fmt="o", color=color, capsize=4)
    ax.set(xticks=x, xticklabels=names, title="Performance by replay window", ylabel="Change vs V2 (percentage points)")
    ax.axhline(0, color="#263846", lw=1)
    ax.legend(fontsize=8, loc="upper left")
    intervals.set(yticks=range(len(rules)), yticklabels=[rule for rule, _ in rules],
                  title="Full 2026 check · 4,726 panels", xlabel="Change vs V2 and 95% weekly intervals")
    intervals.axvline(0, color="#263846", lw=1)
    intervals.invert_yaxis()
    fig.suptitle("V2 one-digit study | Longer-history follow-up", fontsize=16)
    fig.savefig(directory / "long-history-comparison.png", dpi=170)
    plt.close(fig)


if __name__ == "__main__":
    main()
