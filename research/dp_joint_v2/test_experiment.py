import unittest

import numpy as np
import pandas as pd

from research.dp_joint_v2.experiment import base, context, drift
from research.dp_joint_v2.forward import score


class TestFeatures(unittest.TestCase):
    def test_delays_ties_and_role_direction(self):
        frame, _ = base.features(
            [
                ("2026-01-01", "Sridevi", "112", "345"),
                ("2026-01-01", "Time Bazar", "344", "556"),
                ("2026-01-01", "Kalyan Night", "112", "345"),
                ("2026-01-01", "Rajdhani Night", "345", "112"),
            ]
        )
        c, links, roles = context(frame)
        self.assertEqual(c[2, 0], 2)
        self.assertEqual(context(frame, 60)[0][2, 0], 1)
        self.assertEqual(links[5, 23], 0)
        self.assertEqual(links[7, 25], 0)
        self.assertEqual(c[1, 0], 0)
        np.testing.assert_array_equal(roles[2, base.INDEX["122"], :4], [0, 1, 1, 0])
        np.testing.assert_array_equal(roles[1, base.INDEX["112"], 4:], [1, 0, 0, 1])

    def test_target_and_future_independence(self):
        def sample(panel):
            frame, _ = base.features(
                [
                    ("2026-01-01", "Sridevi", panel, "445"),
                    ("2026-01-02", "Sridevi", "345", "677"),
                ]
            )
            return (*context(frame), drift(frame))

        for left, right in zip(sample("123"), sample("112")):
            np.testing.assert_array_equal(left[0], right[0])
        self.assertNotEqual(sample("123")[-1][2, 0], sample("112")[-1][2, 0])

    def test_forward_matches(self):
        planned = pd.DataFrame(
            {
                "date": ["2026-12-19"] * 2,
                "market": ["A"] * 2,
                "side": ["Open", "Close"],
                "digit": [0, 1],
                "v3_digit": [4, 1],
                "p_dp": [0.2, 0.3],
                "p_joint": [0.05, 0.07],
            }
        )
        result = score(planned, {"A": [["2026-12-19", "100", "111"]]})
        self.assertEqual(
            (result["digit_hits"], result["v3_hits"], result["dp"]), (1, 0, 1)
        )
        self.assertEqual(score(planned, {})["unmatched"], 2)
        with self.assertRaises(ValueError):
            score(planned, {"A": [["2026-12-19", "100", None]] * 2})
