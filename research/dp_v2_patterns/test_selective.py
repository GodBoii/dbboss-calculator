"""Regression checks for chronology, selection and DP call accounting."""

import unittest
from datetime import date, timedelta

import numpy as np
from selective import bits, rules, split, summary, threshold, unpack
from selective_features import STAGES, dp, inputs, samples


class SelectiveTests(unittest.TestCase):
    def test_information_boundary(self):
        target = date(2026, 7, 6)
        timings = {"A": [(600, 600), (750, 750)], "B": [(555, 555), (556, 556)]}

        def row(op, cl, peer):
            pairs = {
                ((target - timedelta(days=n)).isoformat(), "A"): ("123", "112")
                for n in range(1, 181)
            }
            pairs[target.isoformat(), "A"] = (op, cl)
            pairs[target.isoformat(), "B"] = peer
            return list(samples(pairs, timings))

        original = row("123", "112", ("112", "123"))
        changed = row("112", "123", ("123", "112"))
        for stage in STAGES:

            def values(r, timed=False, stage=stage):
                return next(inputs(r, stage, timed))

            self.assertEqual(
                values(original, True), values(row("123", "999", ("112", "123")), True)
            )
            self.assertNotIn("earlier A O", values(original, True))
            self.assertEqual(values(original, True)["earlier B O"], "DP")
            if stage == "After":
                self.assertNotEqual(values(original), values(changed))
                self.assertIn("earlier B C", values(original, True))
            else:
                self.assertEqual(values(original), values(changed))
                self.assertNotIn("earlier B C", values(original, True))

    def test_selection_ignores_audit_labels(self):
        days = np.repeat(
            [
                date(year, month, 1)
                for year, month in [(2024, 1), (2025, 1), (2026, 1), (2026, 7)]
            ],
            100,
        )
        x = np.array([[i % 2, i % 3 == 0] for i in range(len(days))], dtype=bool)
        y = x[:, 0].copy()

        def winners():
            selected, _ = rules(x, ["x=1", "y=1"], y, split(days), False)
            return {k: (label, bits(mask)) for k, (label, mask) in selected.items()}

        before = winners()
        self.assertEqual(before["rule"][0], "x=1")
        y[split(days)[3]] ^= True
        self.assertEqual(before, winners())
        self.assertTrue(np.array_equal(unpack(bits(y), len(y)), y))

    def test_abstention_triples_ties_and_weeks(self):
        start = date(2026, 7, 6)
        days = np.array([start, start, start + timedelta(days=14)])
        observed = np.array(list(map(dp, ["123", "111", "112"])))
        scores = np.array([0.2, 0.4, 0.4])
        mask = scores >= threshold(scores, np.ones(3, bool), 1)
        result = summary(days, observed, mask, start, start + timedelta(days=21))
        self.assertEqual(
            (result["hits"], result["calls"], result["active"], result["weeks"]),
            (1, 2, 2, 3),
        )
        self.assertAlmostEqual(result["weekly"], 2 / 3)


if __name__ == "__main__":
    unittest.main()
