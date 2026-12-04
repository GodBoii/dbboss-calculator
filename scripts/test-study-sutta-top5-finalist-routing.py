"""Check that the finalist router ignores all outcomes in the forecast week."""

import runpy
import unittest
from pathlib import Path

import numpy as np


ROUTE = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-finalist-routing.py")))["route"]


class FinalistRoutingTest(unittest.TestCase):
    def test_feedback_is_applied_only_after_the_week(self) -> None:
        weeks = np.repeat([100, 101, 102], 25)
        rewards = np.concatenate([np.ones(25), -np.ones(25), np.zeros(25)])
        result = ROUTE(weeks, rewards, 4, 0.0)
        self.assertFalse(result[:25].any())
        self.assertTrue(result[25:50].all())
        self.assertFalse(result[50:].any())
        rewards[25:50] = 1
        modified = ROUTE(weeks, rewards, 4, 0.0)
        np.testing.assert_array_equal(modified[:50], result[:50])
        self.assertTrue(modified[50:].all())


if __name__ == "__main__":
    unittest.main()
