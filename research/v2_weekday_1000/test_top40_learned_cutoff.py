import unittest

import numpy as np

from top40_learned_cutoff import EXPERTS, fit, inputs, shortlist


class LearnedCutoffTest(unittest.TestCase):
    def test_fit_excludes_ineligible_panels_and_shortlist_preserves_prefix(self) -> None:
        x = np.zeros((2, 80, 1))
        x[:, 36, 0] = 1
        x[:, 39, 0] = -1
        eligible = np.broadcast_to(np.arange(80) >= 36, (2, 80)).copy()
        eligible[:, 38] = False
        x[:, 38, 0] = 1_000_000
        weights = fit(x, eligible, np.array([36, 36]), 0.1)
        base = np.broadcast_to(np.arange(40), (2, 40)).copy()
        picks = shortlist(x @ weights, eligible, base, 36)
        np.testing.assert_array_equal(picks[:, :36], base[:, :36])
        self.assertTrue(np.all(picks[:, 36] == 36))
        self.assertFalse(np.any(picks == 38))

    def test_known_open_features_ignore_actual_close_and_open_features_ignore_target(self) -> None:
        experts = {name: list(range(40)) for name in (*EXPERTS, "sp30")}
        event = {channel: {"experts": experts} for channel in ("open", "close", "known")}
        event["actual"] = [0, 1]
        open_original, *_ = inputs(event, "open")
        known_original, *_ = inputs(event, "known")
        event["actual"] = [0, 219]
        np.testing.assert_array_equal(inputs(event, "known")[0], known_original)
        event["actual"] = [219, 219]
        np.testing.assert_array_equal(inputs(event, "open")[0], open_original)
        self.assertFalse(np.array_equal(inputs(event, "known")[0], known_original))


if __name__ == "__main__":
    unittest.main()
