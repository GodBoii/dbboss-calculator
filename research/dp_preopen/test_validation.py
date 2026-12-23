import unittest

import numpy as np

from exact_score import fit_scores, ranking
from validate_exact import guarded


class ValidationTests(unittest.TestCase):
    def test_held_out_months_do_not_train(self):
        rng = np.random.default_rng(338)
        x = rng.normal(size=(36, 90))
        blocked = np.zeros_like(x, dtype=bool)
        y = rng.integers(90, size=len(x))
        months = np.repeat(["2024-12", "2025-01", "2025-02"], 12)
        train = np.arange(len(x)) % 2 == 0
        first = fit_scores([x], y, blocked, months, train)
        self.assertGreater(np.max(first), 0)
        y[~train] = (y[~train]+1) % 90
        np.testing.assert_array_equal(first, fit_scores([x], y, blocked, months, train))
        np.testing.assert_allclose(first[train], fit_scores([x[train]], y[train], blocked[train], months[train]))

    def test_constrained_swaps(self):
        base = np.arange(90)[None, :]
        blocked = base > 85
        reverse = ranking(base, blocked, base)
        protected = guarded(base, reverse, 2)
        self.assertTrue(protected[0, :10].all())
        self.assertEqual(protected.sum(), 20)
        self.assertTrue(protected[0, 84:86].all())
        np.testing.assert_equal(guarded(base, reverse, 2, base), base < 20)
        confirmed = guarded(base, reverse, 2, reverse)
        self.assertEqual(confirmed.sum(), 20)
        self.assertFalse(confirmed[0, :2].any())
        self.assertFalse((confirmed & blocked).any())


if __name__ == "__main__":
    unittest.main()
