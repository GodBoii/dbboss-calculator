"""Check marginal removal and the strict history cutoff."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-offset-controls.py")))


class OffsetControlTest(unittest.TestCase):
    def test_constant_independent_pairs_leave_no_residual(self) -> None:
        source = np.repeat([1, 3], 60)
        outcome = np.tile(np.repeat([2, 6, 9], 20), 2)
        np.testing.assert_allclose(MODEL["EFFECT"](source, outcome), 0, atol=1e-12)

    def test_target_outcome_never_enters_frequency_or_residual(self) -> None:
        day = date(2026, 7, 1).toordinal()
        dates = np.arange(day - 150, day + 2)
        chart = np.column_stack((dates, dates % 10, (dates * 3) % 10))
        rows = [{"market": "Example", "date": date.fromordinal(day).isoformat()}]
        first = MODEL["residuals"](rows, {"Example": chart}, 2)
        chart[-2:, 1:] = 0
        second = MODEL["residuals"](rows, {"Example": chart}, 2)
        np.testing.assert_array_equal(first, second)


if __name__ == "__main__":
    unittest.main()
