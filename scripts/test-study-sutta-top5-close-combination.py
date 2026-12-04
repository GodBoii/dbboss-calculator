"""Test event eligibility and rotation in the previous-draw Close rule."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-close-combination.py")))


class CloseCombinationTest(unittest.TestCase):
    def test_previous_close_offset_is_rotated_and_target_day_is_excluded(self) -> None:
        day = date(2026, 4, 1).toordinal()
        days = np.arange(day - 100, day + 2)
        digits = 3 * np.arange(len(days)) % 10
        chart = np.column_stack((days, digits, digits))
        rows = [{"date": "2026-04-01", "market": "Example"}]
        forecast = MODEL["one_draw_offsets"](rows, {"Example": chart})
        self.assertEqual(forecast[0].argmax(), digits[-2])
        chart[-2:, 1:] = 8
        np.testing.assert_array_equal(forecast, MODEL["one_draw_offsets"](rows, {"Example": chart}))


if __name__ == "__main__":
    unittest.main()
