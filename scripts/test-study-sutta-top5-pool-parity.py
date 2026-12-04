"""Check that a target with local history can be outside the shared pool."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-pool-parity.py")))


class PoolParityTest(unittest.TestCase):
    def test_outside_market_retains_own_lag_reference(self) -> None:
        ordinal = date(2026, 9, 1).toordinal()
        dates = np.arange(ordinal - 100, ordinal)
        digits = dates % 10
        charts = {
            "Target": np.column_stack([dates, digits, digits]),
            "Pool": np.column_stack([dates, digits, digits]),
        }
        ranks = [[i, 0.1] for i in range(10)]
        rows = [{"date": "2026-09-01", "market": "Target", "v2": [ranks, ranks]}]
        source = {"Pool": charts["Pool"]}
        first = MODEL["offset_picks"](rows, charts, source)
        charts["Target"][:, 1:] = (charts["Target"][:, 1:] + 1) % 10
        second = MODEL["offset_picks"](rows, charts, source)
        self.assertNotEqual(first[0, 0], second[0, 0])
        self.assertEqual(len(set(first[0])), 5)


if __name__ == "__main__":
    unittest.main()
