"""Verify conditioning on the Open panel preserves the result-time boundary."""

import runpy
import unittest
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-open-panel.py")))


class OpenPanelStudyTest(unittest.TestCase):
    def test_known_panel_shape_adds_information_within_the_same_sutta(self) -> None:
        panels = MODEL["PANEL_INDEX"]
        # Both 147 and 228 have Sutta 2, but they differ in kind and digits.
        first, second = panels["147"], panels["228"]
        history = np.array([(day, first if day % 2 else second,
                             panels["348"] if day % 2 else panels["159"]) for day in range(1, 201)])
        predict = MODEL["specialist"]
        first_rates = predict(history, first, 201)
        second_rates = predict(history, second, 201)
        np.testing.assert_array_equal(first_rates[0], second_rates[0])
        self.assertGreater(first_rates[-1][5], second_rates[-1][5])
        for estimate in first_rates + second_rates:
            self.assertAlmostEqual(estimate.sum(), 1)

    def test_same_day_and_future_close_never_train_the_specialist(self) -> None:
        panels = MODEL["PANEL_INDEX"]
        history = np.array([(day, panels["147"], panels["348"]) for day in range(1, 203)])
        predict = MODEL["specialist"]
        earlier = predict(history, panels["147"], 201)
        history[-2:, 2] = panels["159"]
        later = predict(history, panels["147"], 201)
        for expected, actual in zip(earlier, later):
            np.testing.assert_array_equal(expected, actual)


if __name__ == "__main__":
    unittest.main()
