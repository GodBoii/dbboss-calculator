import unittest

from study import INDEX
from top40_joint_digit_bundle import BUNDLES, MEMBER
from top40_digit_guidance import PAIRS


class JointDigitBundleTest(unittest.TestCase):
    def test_present_digit_never_conflicts_with_absent_pair(self) -> None:
        self.assertEqual(len(BUNDLES), 360)
        self.assertTrue(all(digit not in PAIRS[pair] for digit, pair in BUNDLES))

    def test_bundle_requires_all_three_conditions(self) -> None:
        pair = next(i for i, value in enumerate(PAIRS.tolist()) if value == [2, 3])
        bundle = BUNDLES.index((1, pair))
        self.assertTrue(MEMBER[INDEX["145"], bundle])
        self.assertFalse(MEMBER[INDEX["245"], bundle])
        self.assertFalse(MEMBER[INDEX["125"], bundle])
        self.assertFalse(MEMBER[INDEX["135"], bundle])


if __name__ == "__main__":
    unittest.main()
