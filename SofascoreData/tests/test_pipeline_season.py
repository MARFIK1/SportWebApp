import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from sofascore.features import MLFeatureGenerator
from sofascore.managers import FootballDataManager
from sofascore.pipeline import combine_all_seasons_data, scrape_season_matches_incremental

SEASON = "Premier League 25/26"


def finished(event_id, date, home, away, home_score, away_score, season=True):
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
        row["season"] = SEASON
    return row


class UpcomingOnlyScraper:
    def get_all_season_matches(self, _tournament_id, _season_id):
        return []

    def get_all_upcoming_matches(self, _tournament_id, _season_id):
        return [{
            "id": 99,
            "startTimestamp": int(datetime(2025, 9, 1, 15).timestamp()),
            "roundInfo": {"round": 4},
            "homeTeam": {"id": "dundee", "name": "Dundee"},
            "awayTeam": {"id": "brighton", "name": "Brighton"},
        }]


class PipelineSeasonTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.dm = FootballDataManager(self.temporary.name, "league", "england", "premier_league")
        self.raw_file = Path(self.dm.paths["raw"]) / "premier_league_25_26.json"
        self.raw_file.write_text(json.dumps({
            "metadata": {"season": SEASON},
            "matches": [
                finished(1, "2025-08-16", "Celtic", "Dundee", 2, 0, season=False),
                finished(2, "2025-08-17", "Aston", "Brighton", 1, 0),
                finished(3, "2025-08-23", "Celtic", "Aston", 1, 1),
            ],
        }), encoding="utf-8")

    def tearDown(self):
        self.temporary.cleanup()

    def test_incremental_features_count_match_without_season(self):
        scrape_season_matches_incremental(
            UpcomingOnlyScraper(), self.dm, MLFeatureGenerator(), 1, 2, SEASON, delay=0,
        )

        features = json.loads(
            (Path(self.dm.paths["features"]) / "features_premier_league_25_26.json")
            .read_text(encoding="utf-8")
        )
        sample = next(s for s in features["samples"] if s["event_id"] == 3)
        self.assertEqual(sample["home_table_matches"], 1)
        self.assertEqual(sample["home_table_points"], 3)

    def test_combined_raw_keeps_file_season(self):
        combine_all_seasons_data(self.dm)

        combined = json.loads(
            (Path(self.dm.paths["raw"]) / "all_seasons.json").read_text(encoding="utf-8")
        )
        seasons = {m["event_id"]: m.get("season") for m in combined["matches"]}
        self.assertEqual(seasons, {1: SEASON, 2: SEASON, 3: SEASON})


if __name__ == "__main__":
    unittest.main()
