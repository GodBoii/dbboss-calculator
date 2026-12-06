import unittest

import numpy as np

from top40_market_stability import audit_rows


class MarketStabilityTest(unittest.TestCase):
    def test_leave_one_market_out_uses_only_eligible_paired_draws(self) -> None:
        dates = np.array(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"])
        markets = np.array(["A", "A", "B", "C"])
        eligible = np.array([True, True, True, False])
        candidate = np.array([True, True, False, True])
        control = np.array([False, False, True, False])
        result = audit_rows(dates, markets, eligible, candidate, control)["audit"]
        self.assertEqual(result["draws"], 3)
        self.assertEqual(result["gain"], 1)
        self.assertEqual(result["leaveOneMarketOutGain"], [-1, 2])
        self.assertNotIn("C", result["markets"])


if __name__ == "__main__":
    unittest.main()
