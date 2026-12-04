"""Verify each session forecast uses only its own pool."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-session-pool.py")))


class SessionPoolTest(unittest.TestCase):
    def test_other_session_cannot_change_a_session_only_forecast(self) -> None:
        day = date(2026, 9, 1).toordinal()
        dates = np.arange(day - 200, day)
        charts = {market: np.column_stack((dates, dates % 10, (dates * step) % 10))
                  for market, step in (("Day", 1), ("Night", 3))}
        rows = [{"market": market, "date": "2026-09-01", "actual": [3, 5]} for market in ("Night", "Day")]
        forecast = MODEL["separate"](rows, charts, [["Day"], ["Night"]])
        charts["Night"][:, 2] = 1
        modified = MODEL["separate"](rows, charts, [["Day"], ["Night"]])
        for old, new in zip(forecast, modified):
            np.testing.assert_array_equal(old[1], new[1])
        self.assertFalse(np.array_equal(forecast[1][0], modified[1][0]))


if __name__ == "__main__":
    unittest.main()
