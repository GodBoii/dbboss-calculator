"""Verify the exact-five scoring and date boundary of the Sutta experiment."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np

study = runpy.run_path(str(Path(__file__).with_name("evaluate-sutta-top5.py")))


def replay_row(market: str, day: str, actual: tuple[int, int]) -> dict:
    forward = [[digit, 0.1] for digit in range(10)]
    reverse = list(reversed(forward))
    return {
        "market": market, "date": day, "actual": actual,
        "v2": [forward, forward, reverse], "native": [reverse, reverse],
    }


class SuttaReplayTest(unittest.TestCase):
    def setUp(self) -> None:
        day = date.fromisoformat("2026-09-01").toordinal()
        self.charts = {
            name: np.array([(d, d % 10, (d + i) % 10) for d in range(day - 200, day + 2)])
            for i, name in enumerate(("A", "B"))
        }

    def test_exact_five_and_known_close_use_their_own_ranks(self) -> None:
        rows = [replay_row("A", "2026-09-01", (0, 5))]
        results = study["evaluate"](rows, self.charts)
        self.assertEqual(results["open"]["v2"]["validation"]["hits"], 1)
        self.assertEqual(results["close_pre"]["v2"]["validation"]["hits"], 0)
        self.assertEqual(results["close_known"]["v2"]["validation"]["hits"], 1)

    def test_same_day_and_future_chart_rows_never_change_experts(self) -> None:
        rows = [
            replay_row("A", "2026-09-01", (0, 1)),
            replay_row("B", "2026-09-01", (9, 8)),
        ]
        original = study["evaluate"](rows, self.charts)
        for records in self.charts.values():
            records[-2:, 1:] = 7
        self.assertEqual(study["evaluate"](list(reversed(rows)), self.charts), original)

    def test_top_five_cutoff_and_five_unique_digits(self) -> None:
        scores = study["ranked_scores"]([[d, 0.1] for d in range(10)])
        self.assertEqual(study["hit"](scores, 4), 1)
        self.assertEqual(study["hit"](scores, 5), 0)
        with self.assertRaises(ValueError):
            study["ranked_scores"]([[0, 0.1]] * 10)

    def test_late_results_do_not_choose_the_candidate(self) -> None:
        def results(development: int, validation: int, late: int) -> dict:
            return {block: {"hits": hits, "v2_hits": 5}
                    for block, hits in zip(("development", "validation", "late"), (development, validation, late))}

        models = {"v2": results(5, 5, 5), "selected": results(6, 6, 0),
                  "late_winner": results(6, 5, 10), "development_loss": results(4, 10, 10)}
        self.assertEqual(study["select_candidate"](models), "selected")


if __name__ == "__main__":
    unittest.main()
