"""Render the source-aware hit and confidence-coverage comparisons."""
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

    def load(name: str) -> dict:
        return json.loads((directory / name).read_text(encoding="utf-8"))

    timing, edge, fusion = (load(name) for name in (
        "timing-one-digit-results.json", "edge-one-digit-results.json", "fused-one-digit-results.json"))
    names = ("open", "close_pre", "close_known")
    labels = ("Open", "Close before Open", "Close after Open")
    colors = ("#157365", "#4264a1", "#966019")
    fig, (ax, gates) = plt.subplots(1, 2, figsize=(12.2, 5.1), layout="constrained")
    x = np.arange(3)
    methods = ("V2", "Pooled earlier results", "Individual market links", "Combined signals")
    for i, name in enumerate(names):
        t, e, f = timing[name], edge[name], fusion[name]
        rules = (
            t["all_rules"]["V2 at matched timing"]["all checks"],
            t["all_rules"][t["finalist"]]["all checks"],
            e["metrics"][e["finalist"]]["all checks"],
            f["metrics"]["all checks"],
        )
        now = np.array([100 * rule["hits"] / rule["n"] for rule in rules])
        ax.plot(now, np.arange(len(methods)) + (i - 1) * .16, "o", color=colors[i], label=labels[i])
        for metric, line in (("max_probability", "-"), ("margin", "--")):
            points = sorted((100 * call["calls"] / call["scored"], 100 * call["hits"] / call["calls"])
                            for call in t["coverage"][metric].values() if call["calls"])
            gates.plot(*zip(*points), line, marker="o", color=colors[i], alpha=.85)
    ax.set(yticks=range(len(methods)), yticklabels=methods, xlabel="One-digit hit rate (%)",
           title="All 2026 checks · 2,363 panels per channel")
    ax.invert_yaxis()
    ax.legend(fontsize=8)
    ax.grid(axis="x", alpha=.24)
    gates.set(xlabel="Share of scored panels called (%)", ylabel="Hits among calls (%)",
              title="V2 confidence gates · thresholds from 2025")
    gates.text(.97, .04, "Solid: probability  |  Dashed: top-two margin", transform=gates.transAxes,
               fontsize=8, va="bottom", ha="right")
    gates.grid(alpha=.24)
    fig.suptitle("Can earlier results improve a V2 one-digit pick?", fontsize=16, weight="bold")
    fig.savefig(directory / "timing-one-digit-comparison.png", dpi=175)
    plt.close(fig)


if __name__ == "__main__":
    main()
