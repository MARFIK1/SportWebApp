import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import regenerate_all_features


class RegenerationDiscoveryTests(unittest.TestCase):
    def test_keeps_same_competition_name_for_different_countries(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary)
            (data_dir / "league" / "austria" / "bundesliga" / "raw").mkdir(parents=True)
            (data_dir / "league" / "germany" / "bundesliga" / "raw").mkdir(parents=True)

            with patch.object(regenerate_all_features, "DEFAULT_DATA_DIR", str(data_dir)):
                competitions = regenerate_all_features.discover_competitions("league")

            self.assertEqual(
                competitions,
                [("austria", "bundesliga"), ("germany", "bundesliga")],
            )

    def test_match_without_season_counts_in_season_table(self):
        def match(event_id, date, home, away, home_score, away_score, season=True):
            row = {
                "event_id": event_id,
                "date": date,
                "time": "15:00",
                "round": event_id,
                "status": "finished",
                "home_team": home,
                "home_team_id": home.lower(),
                "away_team": away,
                "away_team_id": away.lower(),
                "home_score": home_score,
                "away_score": away_score,
            }
            if season:
                row["season"] = "Premier League 25/26"
            return row

        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary)
            raw_dir = data_dir / "league" / "england" / "premier_league" / "raw"
            raw_dir.mkdir(parents=True)
            (raw_dir / "premier_league_25_26.json").write_text(json.dumps({
                "metadata": {"season": "Premier League 25/26"},
                "matches": [
                    match(1, "2025-08-16", "Celtic", "Dundee", 2, 0, season=False),
                    match(2, "2025-08-17", "Aston", "Brighton", 1, 0),
                    match(3, "2025-08-23", "Celtic", "Aston", 1, 1),
                ],
            }), encoding="utf-8")

            with patch.object(regenerate_all_features, "DEFAULT_DATA_DIR", str(data_dir)):
                regenerate_all_features.regenerate_competition_features(
                    "league", "england", "premier_league", force=True,
                )

            features = json.loads(
                (raw_dir.parent / "features" / "features_premier_league_25_26.json")
                .read_text(encoding="utf-8")
            )
            sample = next(s for s in features["samples"] if s["event_id"] == 3)
            self.assertEqual(sample["home_table_matches"], 1)
            self.assertEqual(sample["home_table_points"], 3)
            self.assertEqual(sample["home_table_position"], 1)


if __name__ == "__main__":
    unittest.main()
