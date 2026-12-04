"""Verify that each target is excluded from its shared offset pool."""

import runpy
import unittest
from datetime import date
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-held-out-market.py")))


class HeldOutMarketTest(unittest.TestCase):
    def test_per_market_pool_keeps_local_history_and_replay_order(self) -> None:
        day = date.fromisoformat("2026-09-01").toordinal()
        dates = np.arange(day - 200, day)
        sequence = np.arange(len(dates))
        charts = {market: np.column_stack((dates, sequence * step % 10, sequence * step % 10))
                  for market, step in (("A", 1), ("B", 3))}
        rank = [[digit, 0.1] for digit in range(10)]
        rows = [{"market": market, "date": "2026-09-01", "v2": [rank, rank]} for market in ("B", "A", "B")]
        actual = MODEL["held_out_picks"](rows, charts)
        predict = MODEL["POOL"]["offset_picks"]
        expected = np.concatenate([predict([row], charts, {market: values for market, values in charts.items()
                                                           if market != row["market"]}) for row in rows])
        np.testing.assert_array_equal(actual, expected)
        self.assertFalse(np.array_equal(actual[0], predict([rows[0]], charts, charts)[0]))


if __name__ == "__main__":
    unittest.main()
