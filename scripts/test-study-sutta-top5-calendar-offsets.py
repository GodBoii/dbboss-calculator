"""Verify exact-date matching and the historical cutoff in calendar offsets."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-calendar-offsets.py")))


class CalendarOffsetTest(unittest.TestCase):
    def test_calendar_lag_skips_a_missing_day(self) -> None:
        chart = np.array([[100, 2, 3], [106, 4, 6], [107, 5, 9]])
        np.testing.assert_array_equal(MODEL["calendar_pairs"](chart, 7, 2), [[107, 6, 7]])

    def test_target_and_later_outcomes_cannot_train_the_offset(self) -> None:
        day = date(2026, 7, 15).toordinal()
        days = np.arange(day - 100, day + 2)
        series = np.column_stack([days, days % 10, (days + 3) % 10])
        charts = {"Example": series}
        rows = [{"market": "Example", "date": date.fromordinal(day).isoformat()}]
        scores, has_anchor = MODEL["calendar_forecasts"](charts, rows, 7, 2)
        self.assertTrue(has_anchor[0])
        series[-2:, 1:] = 9
        updated, _ = MODEL["calendar_forecasts"](charts, rows, 7, 2)
        np.testing.assert_array_equal(updated, scores)


if __name__ == "__main__":
    unittest.main()
