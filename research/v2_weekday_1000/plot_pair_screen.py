"""Render historical digit-pair persistence and fixed-budget replay results."""

import argparse
import csv
import json
from datetime import date
from pathlib import Path

import numpy as np
from matplotlib import pyplot as plt
from matplotlib.colors import TwoSlopeNorm
from matplotlib.ticker import MaxNLocator

from pair_features import PAIR_ACTIVE, pair_lift, sufficient_counts
from pair_screen import PERIODS
from study import CHANNELS, load_history

LABELS = ("Open", "Close before Open", "Close after Open")
ACCENT = "#096b72"
INK = "#172a37"
PAPER = "#fcfaf6"


def history_figure(history: dict[str, np.ndarray], output: Path) -> None:
    quarters = (("Jan–Mar", date(2026, 1, 1), date(2026, 4, 1)),
                ("Apr–Jun", date(2026, 4, 1), date(2026, 7, 1)),
                ("Jul–Sep", date(2026, 7, 1), date(2026, 10, 1)),
                ("Oct–Nov", date(2026, 10, 1), date(2026, 11, 27)))
    rows = np.concatenate(list(history.values()))
    rows = rows[rows[:, 1] < 4]
    lifts = []
    for column in (2, 3):
        series = []
        for _, start, end in quarters:
            keep = (rows[:, 0] >= start.toordinal()) & (rows[:, 0] < end.toordinal())
            series.append(pair_lift(sufficient_counts(rows[keep, column]), prior=24))
        lifts.append(np.array(series))
    scale = max(0.01, max(np.abs(series[:, 1:]).max() for series in lifts))
    figure, axes = plt.subplots(2, 4, figsize=(13, 7.9), layout="constrained")
    figure.suptitle("Digit-pair patterns shift across the year", x=0.035, ha="left", fontsize=22, weight="bold")
    for i, (side, kind) in enumerate(((0, 2), (1, 2), (0, 1), (1, 1))):
        series = lifts[side][:, kind]
        active = PAIR_ACTIVE[kind]
        ax = axes[i // 2, (i % 2) * 2]
        data = np.ma.masked_where(~active.reshape(10, 10), series[-1].reshape(10, 10))
        image = ax.imshow(data, cmap="RdBu_r", norm=TwoSlopeNorm(vmin=-scale, vcenter=0, vmax=scale))
        ax.set_title(f"{'Open' if side == 0 else 'Close'} {'SP' if kind == 2 else 'DP'} · Oct–Nov", loc="left", weight="bold")
        ax.set_xticks(range(10))
        ax.set_yticks(range(10))
        ax.tick_params(length=0)
        corr = np.corrcoef(series[:, active])
        ax = axes[i // 2, (i % 2) * 2 + 1]
        ax.imshow(corr, cmap="PuBuGn", vmin=-0.25, vmax=1)
        ax.set_title("Between-period correlation", loc="left", fontsize=10)
        ax.set_xticks(range(4), [label for label, _, _ in quarters], rotation=35, ha="right", fontsize=8)
        ax.set_yticks(range(4), [label for label, _, _ in quarters], fontsize=8)
        for row in range(4):
            for column in range(4):
                value = corr[row, column]
                ax.text(column, row, f"{value:.2f}", ha="center", va="center", fontsize=8,
                        color="white" if value > 0.65 else INK)
        ax.tick_params(length=0)
    figure.colorbar(image, ax=axes, shrink=0.7, location="bottom", pad=0.025,
                    label="Log ratio of observed to expected pair counts, adjusted for digit frequency and panel type")
    figure.savefig(output, dpi=150, facecolor=PAPER)
    plt.close(figure)


def replay_figure(result: dict, recipes: list[dict], output: Path) -> None:
    figure, axes = plt.subplots(2, 3, figsize=(13, 7.8), layout="constrained")
    figure.suptitle("Which fixed-budget gains survived October and November?", x=0.035, ha="left",
                    fontsize=19, weight="bold")
    for i, (ax, weekly_ax, channel) in enumerate(zip(axes[0], axes[1], CHANNELS, strict=True)):
        rows = [row for row in recipes if row["channel"] == channel and row["endpoint"] == "filled60"]
        selection = [sum(int(row[month]) for month in PERIODS[:4]) for row in rows]
        held = [int(row["Oct"]) + int(row["Nov"]) for row in rows]
        ax.scatter(selection, held, alpha=0.19, s=12, color=ACCENT, linewidths=0)
        ax.axhline(0, color="#ad7a51", linewidth=1)
        ax.axvline(0, color="#ad7a51", linewidth=1)
        summary = result["channels"][channel]["filled60"]
        base = np.array(summary["baseline"])
        for number, stage in enumerate(summary["selected"], start=1):
            delta = np.array(stage["hits"]) - base
            ax.scatter(delta[:4].sum(), delta[4:].sum(), s=60, color="#a3342a", edgecolor=PAPER, zorder=4)
            ax.annotate(str(number), (delta[:4].sum(), delta[4:].sum()), xytext=(5, 5), textcoords="offset points",
                        fontsize=9, color="#a3342a", weight="bold")
        cutoff = summary.get("cutoff_challenge")
        if cutoff and cutoff["selected"]:
            delta = np.array(cutoff["hits"]) - base
            ax.scatter(delta[:4].sum(), delta[4:].sum(), s=50, marker="D", color="#7a502d",
                       edgecolor=PAPER, zorder=4)
        ax.set_title(LABELS[i], loc="left", weight="bold")
        ax.set_xlabel("Net hits in March–September")
        ax.set_ylabel("Net hits in Oct–Nov" if i == 0 else "")
        weekly = summary["evaluation"]["weekly_gains"]
        labels = list(weekly)
        cumulative = np.cumsum(list(weekly.values()))
        weekly_ax.axhline(0, color="#ad7a51", linewidth=1)
        weekly_ax.plot(range(len(labels)), cumulative, marker="o", markersize=4, color=ACCENT)
        weekly_ax.set_xticks(range(0, len(labels), 2), [label[5:] for label in labels[::2]], fontsize=8)
        weekly_ax.set_xlabel("Week starting (MM-DD)")
        weekly_ax.set_ylabel("Cumulative change in hits" if i == 0 else "")
        weekly_ax.yaxis.set_major_locator(MaxNLocator(integer=True))
        weekly_ax.grid(axis="y", alpha=0.2)
    for ax in axes.flat:
        ax.spines[["top", "right"]].set_visible(False)
    figure.savefig(output, dpi=150, facecolor=PAPER)
    plt.close(figure)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("results", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    history_figure(load_history(args.source), args.output / "pair-history.png")
    result = json.loads((args.results / "pair-screen-results.json").read_text(encoding="utf-8"))
    with (args.results / "pair-variants.csv").open(encoding="utf-8", newline="") as stream:
        recipes = list(csv.DictReader(stream))
    replay_figure(result, recipes, args.output / "pair-replay.png")


if __name__ == "__main__":
    main()
