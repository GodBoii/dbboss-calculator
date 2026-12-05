import unittest

import numpy as np

from study import INDEX
from top40_specialist_frequency import frequency


class SpecialistFrequencyTest(unittest.TestCase):
    def test_neither_market_can_use_target_day_results(self) -> None:
        first, second = INDEX["112"], INDEX["123"]
        chart = np.array([[100, 1, first, second], [101, 2, second, first], [102, 3, first, first]])
        original = {"A": chart, "B": chart.copy()}
        changed = {market: entries.copy() for market, entries in original.items()}
        for entries in changed.values():
            entries[-1, 2:] = second
        for channel, opened in (("open", None), ("known", first)):
            np.testing.assert_array_equal(frequency(original, "A", 102, channel, opened, 180),
                                          frequency(changed, "A", 102, channel, opened, 180))


if __name__ == "__main__":
    unittest.main()
