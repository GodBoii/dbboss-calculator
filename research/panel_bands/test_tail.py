"""Regression checks for the frozen SP prefix and information cutoffs."""

import unittest

import numpy as np

from research.panel_bands.tail import PANELS, evaluate, features, indices


class TailTest(unittest.TestCase):
    def setUp(self):
        self.history = [
            ("2023-09-01", "A", "126", "123"),
            ("2026-01-01", "A", "123", "456"),
            ("2026-01-01", "B", "789", "246"),
            ("2026-01-02", "A", "789", "245"),
        ]
        self.rows = [
            {
                "date": "2026-01-01",
                "market": "A",
                "side": s,
                "actual": p,
                "a": PANELS[::4],
                "b": PANELS,
            }
            for s, p in [("open", "123"), ("close", "456")]
        ]

    def test_cutoffs(self):
        original = features(self.history, self.rows)
        changed = self.history.copy()
        changed[1:] = [
            ("2026-01-01", "A", "789", "246"),
            ("2026-01-01", "B", "124", "125"),
            ("2026-01-02", "A", "156", "189"),
        ]
        altered = features(
            changed,
            [dict(self.rows[0], actual="789"), dict(self.rows[1], actual="246")],
        )
        for key in original:
            np.testing.assert_array_equal(original[key][0], altered[key][0])
        self.assertFalse(
            np.array_equal(original["openOverlap"][1], altered["openOverlap"][1])
        )
        changed[1] = ("2026-01-01", "A", "123", "246")
        altered = features(changed, [self.rows[0], dict(self.rows[1], actual="246")])
        for key in original:
            np.testing.assert_array_equal(original[key], altered[key])

    def test_noncontiguous_first_block(self):
        first = indices([r["a"][::-1] for r in self.rows])
        original = first.copy()
        signals = features(self.history, self.rows)
        audit = {}
        weights = np.ones((2, len(signals) + 4))
        _, hits = evaluate(self.rows, first, signals, weights, audit)
        np.testing.assert_array_equal(first, original)
        self.assertIn("ridge", hits)
        for lists in audit.values():
            for row, tail in zip(self.rows, lists):
                self.assertEqual(len(tail), 30)
                self.assertEqual(len(set(row["a"] + tail)), 60)
        self.assertEqual(
            audit["baseline"][0], [p for p in PANELS if p not in self.rows[0]["a"]][:30]
        )
