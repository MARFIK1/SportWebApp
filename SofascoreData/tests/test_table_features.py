import unittest

from sofascore.features import MLFeatureGenerator


def match(date, home, away, status, home_score=None, away_score=None):
    return {
        "date": date,
        "home_team": home,
        "away_team": away,
        "status": status,
        "home_score": home_score,
        "away_score": away_score,
    }


PLAYED_DRAW = match("2025-08-10", "Alpha", "Bravo", "finished", 0, 0)
POSTPONED = match("2025-08-17", "Alpha", "Charlie", "postponed")
STALE_SCHEDULED = match("2025-08-20", "Bravo", "Charlie", "notstarted")
HISTORY = [PLAYED_DRAW, POSTPONED, STALE_SCHEDULED]
TARGET_DATE = "2025-09-01"


class TableFeatureTests(unittest.TestCase):
    def setUp(self):
        self.generator = MLFeatureGenerator()

    def test_played_goalless_draw_counts_in_table(self):
        table = self.generator.compute_table_position("Alpha", HISTORY, TARGET_DATE)

        self.assertEqual(table["table_matches"], 1)
        self.assertEqual(table["table_points"], 1)

    def test_match_without_score_is_left_out_of_table(self):
        table = self.generator.compute_table_position("Charlie", HISTORY, TARGET_DATE)

        self.assertEqual(table["table_matches"], 0)
        self.assertEqual(table["table_points"], 0)

    def test_match_without_score_is_left_out_of_schedule_strength(self):
        sos = self.generator.compute_strength_of_schedule("Alpha", HISTORY, TARGET_DATE)

        self.assertEqual(sos, {"sos_avg_position": 1.0, "sos_avg_ppg": 1.0})


if __name__ == "__main__":
    unittest.main()
