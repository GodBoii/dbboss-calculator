import unittest

from study import KIND
from top40_dp_recovery import swap_doubles


class DoublePanelRecoveryTest(unittest.TestCase):
    def test_only_tail_sp_is_swapped_and_support_ranks_a_dp_higher(self) -> None:
        singles = [i for i, kind in enumerate(KIND) if kind == 3]
        doubles = [i for i, kind in enumerate(KIND) if kind == 2]
        base = [doubles[0], *singles[:39]]
        dedicated = [doubles[1], doubles[2], *doubles[3:41]]
        support = [doubles[2], *singles[40:79]]
        candidate = swap_doubles(base, dedicated, [support], 1, 2)
        self.assertEqual(candidate[:-1], base[:-1])
        self.assertEqual(candidate[-1], doubles[2])
        self.assertEqual(len(set(candidate)), 40)


if __name__ == "__main__":
    unittest.main()
