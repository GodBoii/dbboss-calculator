"""Test that expert feedback cannot change a forecast from its own week."""

import runpy
import unittest
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-close-expert-mix.py")))


class ExpertMixTest(unittest.TestCase):
    def test_outcomes_only_affect_later_weeks(self) -> None:
        weeks = np.array([10, 10, 11, 11, 13])
        scores = np.tile(np.array([[[0.2, 0.1], [0.1, 0.2], [0.15, 0.15]]]), (5, 1, 1))
        hits = np.zeros((5, 3), dtype=int)
        mix = MODEL["weighted_forecasts"]
        baseline = mix(weeks, scores, hits, 0.85)
        hits[2:4, 1] = 1
        updated = mix(weeks, scores, hits, 0.85)
        np.testing.assert_array_equal(baseline[:4], updated[:4])
        self.assertGreater(updated[4, 1], baseline[4, 1])
        self.assertLess(updated[4, 1], mix(weeks, scores, hits, 1.0)[4, 1])


if __name__ == "__main__":
    unittest.main()
