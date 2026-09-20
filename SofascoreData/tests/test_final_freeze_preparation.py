import json
import tempfile
import unittest
from pathlib import Path

from thesis.prepare_final_freeze_dataset import synchronize_freeze_raw_records


class FinalFreezePreparationTests(unittest.TestCase):
    def test_verified_record_replaces_upcoming_and_placeholder_duplicates(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            raw_dir = root / "international" / "world_cup" / "raw"
            raw_dir.mkdir(parents=True)
            paths = [raw_dir / "world_cup_2026.json", raw_dir / "backup_2026.json"]
            for path, status in zip(paths, ("upcoming", "finished")):
                path.write_text(
                    json.dumps({
                        "matches": [{
                            "event_id": 12813008,
                            "date": "2026-07-14",
                            "status": status,
                            "home_team": "W97",
                            "home_team_id": 865193,
                            "away_team": "W98",
                            "away_team_id": 865196,
                        }],
                    }),
                    encoding="utf-8",
                )

            labels = {
                "12813008": {
                    "date": "2026-07-14",
                    "home_team": "France",
                    "away_team": "Spain",
                    "home_score": "0",
                    "away_score": "2",
                },
            }
            verified = {
                "12813008": {
                    "event_id": 12813008,
                    "date": "2026-07-14",
                    "status": "finished",
                    "home_team": "France",
                    "home_team_id": 4481,
                    "away_team": "Spain",
                    "away_team_id": 4698,
                    "home_score": 0,
                    "away_score": 2,
                    "home_cornerkicks": 7,
                    "away_cornerkicks": 1,
                },
            }

            summary = synchronize_freeze_raw_records(root, labels, verified)

            self.assertEqual(summary["verified_rows_used"], 1)
            self.assertEqual(summary["raw_files_changed"], 2)
            for path in paths:
                row = json.loads(path.read_text(encoding="utf-8"))["matches"][0]
                self.assertEqual(row["status"], "finished")
                self.assertEqual(row["home_team"], "France")
                self.assertEqual(row["home_team_id"], 4481)
                self.assertEqual(row["away_team"], "Spain")
                self.assertEqual(row["away_team_id"], 4698)
                self.assertEqual(row["home_cornerkicks"], 7)


if __name__ == "__main__":
    unittest.main()
