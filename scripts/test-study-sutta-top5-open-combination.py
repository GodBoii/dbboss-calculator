"""Verify the Open weekday specialist uses earlier matching weekdays only."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-open-combination.py")))


class OpenCombinationTest(unittest.TestCase):
    def test_weekday_frequencies_exclude_target_and_other_weekdays(self) -> None:
        target = date(2026, 9, 7)
        day = target.toordinal()
        chart = np.array([[day - 14, 9, 2], [day - 7, 9, 6], [day - 1, 1, 6], [day, 1, 6]])
        rows = [{"date": target.isoformat(), "market": "Example"}]
        forecast = MODEL["weekday_scores"]({"Example": chart}, rows)
        self.assertEqual(int(forecast[0].argmax()), 9)
        self.assertAlmostEqual(float(forecast[0, 9]), 7 / 52)
        chart[-2:, 1] = 9
        np.testing.assert_array_equal(forecast, MODEL["weekday_scores"]({"Example": chart}, rows))


if __name__ == "__main__":
    unittest.main()
