import unittest

import numpy as np

from research.dp_joint_v3.direct import base, context, inputs, labels, previous_counts
from research.dp_joint_v3.hybrid import fit, project


class TestDigitModels(unittest.TestCase):
    def test_digit_labels(self):
        frame, _ = base.features(
            [
                ("2025-01-01", "Sridevi", "100", "000"),
                ("2025-01-02", "Sridevi", "123", "344"),
            ]
        )
        y = labels(frame)
        np.testing.assert_array_equal(y.sum(axis=1), [2, 0, 0, 2])
        np.testing.assert_array_equal(np.flatnonzero(y[0]), [0, 1])

    def test_window(self):
        a = np.arange(1, 7)[:, None]
        result = previous_counts(a, [np.array([0, 2, 4, 5]), np.array([1, 3])], 2)
        np.testing.assert_array_equal(result[:, 0], [0, 0, 1, 2, 4, 8])

    def test_no_self_or_future_information(self):
        def generate(p):
            frame, _ = base.features(
                [
                    ("2025-01-01", "Sridevi", "123", "114"),
                    ("2025-01-01", "Time Bazar", p, "445"),
                    ("2025-01-02", "Sridevi", "112", "456"),
                ]
            )
            _, links, _ = context(frame)
            return inputs(frame, links)

        before = generate("233")
        after = generate("345")
        np.testing.assert_array_equal(before[:3], after[:3])
        self.assertFalse(np.array_equal(before[3], after[3]))
        self.assertFalse(np.array_equal(before[4], after[4]))

    def test_projected_fit_matches_explicit_design(self):
        rng = np.random.default_rng(819)
        x = rng.normal(size=(20, 90, 3))
        z = rng.normal(size=(20, 10, 4))
        y = rng.integers(90, size=20)
        full = np.concatenate([x, z[:, base.REP], z[:, base.SINGLE]], axis=2)
        ref = full @ base.fit_ranker(full, y)
        w, v = fit(x, z, y)
        np.testing.assert_allclose(x @ w + project(z, v), ref, atol=1e-6)
