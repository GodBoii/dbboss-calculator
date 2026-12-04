"""Check that a market's labels cannot change its forecasts within the same week."""

import copy
import runpy
import unittest
from datetime import date, timedelta
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-market-robustness.py")))


class MarketRobustnessTest(unittest.TestCase):
    def test_selector_delays_updates_until_the_next_week(self) -> None:
        start = date(2026, 8, 3)
        baseline = [[digit, 0.1] for digit in range(10)]
        rows = [{
            "date": (start + timedelta(days=i // 5)).isoformat(), "market": "Example",
            "actual": [9, 0], "v2": [baseline] * 3,
        } for i in range(40)]
        candidate = np.tile([5, 6, 7, 8, 9], (len(rows), 1))
        revised = copy.deepcopy(rows)
        for row in revised[:35]:
            row["actual"][0] = 0
        forecast = MODEL["choose_locally"](rows, candidate, 0, 0.75, 0)
        recovery = MODEL["choose_locally"](revised, candidate, 0, 0.75, 0)
        np.testing.assert_array_equal(forecast[:35], recovery[:35])
        np.testing.assert_array_equal(forecast[-1, 5:], np.ones(5))
        np.testing.assert_array_equal(recovery[-1, :5], np.ones(5))


if __name__ == "__main__":
    unittest.main()
