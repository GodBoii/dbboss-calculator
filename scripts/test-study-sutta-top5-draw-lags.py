"""Verify modulo shifts and the weekly feedback boundary."""

import runpy
import unittest
from pathlib import Path

import numpy as np


LAGS = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-draw-lags.py")))


class DrawLagStudyTest(unittest.TestCase):
    def test_lag_pairs_preserve_the_target_draw_date(self) -> None:
        history = np.array([[100, 9, 8], [101, 4, 7], [103, 2, 1], [104, 1, 0]])
        result = LAGS["transitions"](history, 1, 2, 2)
        np.testing.assert_array_equal(result, [[103, 4], [104, 4]])

    def test_weekly_experts_can_only_learn_from_completed_weeks(self) -> None:
        rows = [{"date": iso} for iso in ("2026-09-07", "2026-09-14") for _ in range(20)]
        scores = np.tile(np.stack((np.arange(10), -np.arange(10))), (40, 1, 1))
        labels = np.full(40, 9)
        first = LAGS["choose_by_week"](rows, labels, scores)
        labels[:20] = 0
        revised = LAGS["choose_by_week"](rows, labels, scores)
        np.testing.assert_array_equal(first[:20], revised[:20])
        self.assertGreater(first[-1, 9], first[-1, 0])
        self.assertGreater(revised[-1, 0], revised[-1, 9])


if __name__ == "__main__":
    unittest.main()
