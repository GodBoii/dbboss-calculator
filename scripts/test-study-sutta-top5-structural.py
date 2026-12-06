"""Test Sutta marginalization and strict replay inputs."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-structural.py")))


class StructuralSuttaTest(unittest.TestCase):
    def test_panel_mass_is_summed_by_digit(self) -> None:
        scores = np.full((2, 220), -np.inf)
        picks = [0, 1, 10]
        scores[:, picks] = np.log([0.3, 0.3, 0.4])
        expected = np.bincount(MODEL["SUTTA"][picks], [0.3, 0.3, 0.4], minlength=10)
        np.testing.assert_allclose(MODEL["marginalize"](scores), np.tile(expected, (2, 1)))

    def test_target_close_and_future_rows_do_not_change_forecasts(self) -> None:
        day = date(2026, 10, 1).toordinal()
        dates = np.arange(day - 280, day + 2)
        draws = np.column_stack((dates, dates % 7, dates % 220, (dates + 4) % 220))
        history = {"A": draws.copy(), "B": draws.copy()}
        original = [MODEL["predict"](history, "A", day, channel) for channel in range(3)]
        for rows in history.values():
            rows[-2:, 3] = 19
            rows[-1:, 2] = 99
        for channel, expected in enumerate(original):
            np.testing.assert_array_equal(MODEL["predict"](history, "A", day, channel), expected)


if __name__ == "__main__":
    unittest.main()
