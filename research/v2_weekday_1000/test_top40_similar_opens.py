import unittest

import numpy as np

from study import INDEX
from top40_similar_opens import context_lift


class SimilarOpenTest(unittest.TestCase):
    def test_historical_matching_excludes_every_target_date(self):
        first, second = INDEX["112"], INDEX["890"]
        rows = np.array([[10, 0, first, first], [11, 1, second, second], [12, 2, first, first]])
        history = {"A": rows, "B": rows.copy()}
        for channel, declared in [("known", first), ("open", None)]:
            scores = context_lift(history, "A", 12, channel, declared, 1, 0.2)
            changed = {market: chart.copy() for market, chart in history.items()}
            for chart in changed.values():
                chart[-1, 2:] = second
            np.testing.assert_array_equal(scores, context_lift(changed, "A", 12, channel, declared, 1, 0.2))
        first_scores = context_lift(history, "A", 12, "known", first, 1, 0.2)
        second_scores = context_lift(history, "A", 12, "known", second, 1, 0.2)
        self.assertGreater(first_scores[first], second_scores[first])


if __name__ == "__main__":
    unittest.main()
