"""Verify paired gains and leave-one-quarter-out denominators."""

import runpy
import unittest
from pathlib import Path

import numpy as np


STUDY = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-uncertainty.py")))


class UncertaintyTest(unittest.TestCase):
    def test_quarter_exclusions_keep_each_draw_paired(self) -> None:
        rows = [{"date": day} for day in ("2025-12-31", "2026-01-01", "2026-01-15", "2026-04-08")]
        baseline = np.array([[0, 1, 2, 3, 4]] * 4)
        candidate = np.array([[0, 1, 2, 3, 5]] * 4)
        result = STUDY["sensitivity"](rows, baseline, candidate, np.array([4, 5, 5, 3]))
        self.assertEqual((result["baseline_hits"], result["candidate_hits"], result["net_gain"]), (2, 3, 1))
        self.assertEqual(result["quarters"]["2025-Q4"]["gain_pp_without_quarter"], 66.67)
        self.assertEqual(result["quarters"]["2026-Q1"]["gain_pp_without_quarter"], -50)
        self.assertEqual(result["quarters"]["2026-Q2"]["gain_pp_without_quarter"], 33.33)

    def test_interval_requires_multiple_blocks(self) -> None:
        self.assertIsNone(STUDY["clustered_interval"]({"single": (7, 100)}, .95))
        self.assertEqual(STUDY["clustered_interval"]({"a": (1, 10), "b": (2, 20)}, .95), [10, 10])


if __name__ == "__main__":
    unittest.main()
