"""Test panel-type priors and the declared Open conditioning."""

import runpy
import unittest
from pathlib import Path

import numpy as np


MODEL = runpy.run_path(str(Path(__file__).with_name("study-sutta-top5-panel-mixture.py")))


class PanelMixtureTest(unittest.TestCase):
    def test_each_legal_panel_type_covers_suttas_equally(self) -> None:
        panels = MODEL["PANEL"]
        for kind, count in enumerate((1, 9, 12), start=1):
            digits = panels["SUMS"][panels["KINDS"] == kind]
            np.testing.assert_array_equal(np.bincount(digits, minlength=10), [count] * 10)

    def test_declared_open_changes_the_mixture_but_not_the_static_rate(self) -> None:
        index = MODEL["PANEL"]["PANEL_INDEX"]
        history = np.array([(day, index["147"], index["348"]) if day % 2
                            else (day, index["228"], index["112"]) for day in range(1, 220)])
        features = MODEL["forecasts"]
        static, for_distinct, correction = features(history, history, 1, 2, 3)
        other_static, for_double, _ = features(history, history, 1, 2, 2)
        np.testing.assert_array_equal(static, other_static)
        np.testing.assert_allclose(correction, for_distinct - static)
        self.assertGreater(for_distinct[5], for_double[5])
        self.assertGreater(for_double[4], for_distinct[4])
        self.assertAlmostEqual(for_distinct.sum(), 1.0)


if __name__ == "__main__":
    unittest.main()
