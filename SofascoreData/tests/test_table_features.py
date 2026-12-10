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


def played(event_id, date, home, away, home_score, away_score):
    return {
        **match(date, home, away, "finished", home_score, away_score),
        "event_id": event_id,
        "time": "15:00",
        "season": "League 25/26",
    }


class PlayedHistoryTests(unittest.TestCase):
    TARGET = {
        "event_id": 100,
        "date": "2025-09-20",
        "time": "15:00",
        "season": "League 25/26",
        "home_team": "Alpha",
        "away_team": "Bravo",
    }
    HISTORY = [
        played(1, "2025-08-09", "Alpha", "Bravo", 0, 0),
        played(2, "2025-08-16", "Charlie", "Alpha", 1, 2),
        played(3, "2025-08-23", "Bravo", "Charlie", 3, 1),
        played(4, "2025-08-30", "Alpha", "Charlie", 0, 0),
        played(5, "2025-09-06", "Charlie", "Bravo", 2, 2),
    ]
    UNPLAYED = [
        {**match("2025-09-17", "Bravo", "Alpha", "postponed"), "event_id": 6,
         "season": "League 25/26"},
        {**match("2025-09-13", "Alpha", "Charlie", "notstarted"), "event_id": 7,
         "season": "League 25/26"},
    ]

    def features(self, history, team_history=None):
        return MLFeatureGenerator().generate_match_features(
            self.TARGET, history, team_history_matches=team_history,
        )

    def test_unplayed_matches_do_not_change_features(self):
        baseline = self.features(self.HISTORY)

        self.assertEqual(self.features(self.HISTORY + self.UNPLAYED), baseline)
        self.assertEqual(
            self.features(self.HISTORY + self.UNPLAYED, self.HISTORY + self.UNPLAYED),
            self.features(self.HISTORY, self.HISTORY),
        )

    def test_goalless_draws_count_in_form(self):
        features = self.features(self.HISTORY + self.UNPLAYED)

        self.assertEqual(features["home_form_matches"], 3)
        self.assertEqual(features["home_form_draws"], 2)
        self.assertEqual(features["home_form_points"], 5)
        self.assertEqual(features["home_rest_days"], 21)
        self.assertEqual(features["h2h_matches"], 1)
        self.assertEqual(features["h2h_draws"], 1)


if __name__ == "__main__":
    unittest.main()
