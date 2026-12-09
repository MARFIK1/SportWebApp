import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import predict_today


class PredictionSelectionTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(setattr, predict_today, "SELECTED_EVENT_ID", None)
        self.addCleanup(setattr, predict_today, "SELECTED_VARIANTS", None)

    def run_main(self, *args):
        with (
            patch("sys.argv", ["predict_today.py", "2026-12-12", "--repredict", "--no-report", *args]),
            patch.object(predict_today, "_sync_local_finished_international_team_history", return_value=0),
            patch.object(predict_today, "load_existing_report", return_value=None),
        ):
            predict_today.main()

    def test_flags_select_one_event_and_one_variant(self):
        self.run_main("--event-id", "42", "--variant", "without_odds")
        self.assertEqual(predict_today.SELECTED_EVENT_ID, "42")
        self.assertEqual(predict_today.SELECTED_VARIANTS, {"without_odds"})

        self.run_main()
        self.assertIsNone(predict_today.SELECTED_EVENT_ID)
        self.assertIsNone(predict_today.SELECTED_VARIANTS)

    def test_rejects_non_positive_event_id(self):
        with self.assertRaises(SystemExit) as exit_info:
            self.run_main("--event-id", "0")
        self.assertEqual(exit_info.exception.code, 2)

    def test_event_filter_keeps_only_the_selected_match(self):
        matches = [{"event_id": 42, "home": "A"}, {"event_id": 7, "home": "B"}, {"home": "C"}]
        self.assertEqual(predict_today._selected_event_matches(matches), matches)

        predict_today.SELECTED_EVENT_ID = "42"
        self.assertEqual(predict_today._selected_event_matches(matches), [matches[0]])

    def test_variant_selection_skips_other_models_including_odds_refresh(self):
        with tempfile.TemporaryDirectory() as models_dir:
            for config in predict_today.MODEL_VARIANT_CONFIG.values():
                (Path(models_dir) / config["filename"]).write_bytes(b"")
            loaded = []

            def load_artifact(_predictor_class, _data_dir, models_path):
                loaded.append(Path(models_path).name)
                return SimpleNamespace()

            module = SimpleNamespace(UniversalPredictor=object)
            with (
                patch.object(predict_today, "MODELS_DIR", Path(models_dir)),
                patch.object(predict_today, "_load_predictor_module", return_value=module),
                patch.object(predict_today, "_load_predictor_artifact", side_effect=load_artifact),
                patch.object(predict_today, "_create_predictor", side_effect=AssertionError("training")),
            ):
                self.assertEqual(set(predict_today.load_models()), {"without_odds", "with_odds"})

                predict_today.SELECTED_VARIANTS = {"without_odds"}
                loaded.clear()
                self.assertEqual(set(predict_today.load_models()), {"without_odds"})
                self.assertEqual(predict_today.load_models(["with_odds"]), {})
                self.assertEqual(loaded, ["universal_predictor.pkl"])

    def test_no_train_stops_when_the_default_model_is_missing(self):
        with tempfile.TemporaryDirectory() as models_dir:
            module = SimpleNamespace(UniversalPredictor=object)
            with (
                patch.object(predict_today, "MODELS_DIR", Path(models_dir)),
                patch.object(predict_today, "_load_predictor_module", return_value=module),
                patch.object(predict_today, "_create_predictor", side_effect=AssertionError("training")) as create,
                patch.object(predict_today, "ALLOW_TRAINING", False),
            ):
                with self.assertRaises(SystemExit) as exit_info:
                    predict_today.load_models(["without_odds"])
            self.assertEqual(exit_info.exception.code, 1)
            create.assert_not_called()
            self.assertEqual(list(Path(models_dir).iterdir()), [])

    def test_no_train_flag_reaches_model_loading(self):
        self.addCleanup(setattr, predict_today, "ALLOW_TRAINING", True)
        self.run_main("--no-train")
        self.assertFalse(predict_today.ALLOW_TRAINING)
        self.run_main()
        self.assertTrue(predict_today.ALLOW_TRAINING)


DATE = "2999-01-01"


class OneOfTwoLocalMatchesTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(setattr, predict_today, "SELECTED_EVENT_ID", None)
        self.addCleanup(setattr, predict_today, "SELECTED_VARIANTS", None)
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.data_dir, self.reports_dir = root / "data", root / "reports"
        upcoming = self.data_dir / "league" / "england" / "premier_league" / "raw" / "upcoming"
        upcoming.mkdir(parents=True)
        (upcoming / f"upcoming_scheduled_{DATE}.json").write_text(json.dumps({"matches": [
            {"event_id": event_id, "date": DATE, "time": "18:00", "status": "notstarted",
             "start_timestamp": 32503744800, "home_team": f"Home{event_id}", "away_team": f"Away{event_id}",
             "home_team_id": event_id * 10, "away_team_id": event_id * 10 + 1, "home_score": None, "away_score": None}
            for event_id in (101, 102)
        ]}), encoding="utf-8")
        self.enterContext(patch.object(predict_today, "DATA_DIR", self.data_dir))
        self.enterContext(patch.object(predict_today, "REPORTS_DIR", self.reports_dir))
        self.enterContext(patch.object(predict_today, "TEAM_HISTORY_DIR", self.data_dir / "team_history"))
        self.enterContext(patch.object(predict_today, "load_models", return_value={}))
        self.predicted = []

    def predict(self, prediction, note):
        def predict_matches(matches, _predictors):
            self.predicted.append(sorted(m["event_id"] for m in matches))
            consensus = {"prediction": prediction, "agreement": "2/2", "agreement_pct": 100,
                         "avg_probabilities": {"HOME": 40, "DRAW": 30, "AWAY": 30}}
            return [{
                "match": m, "default_prediction_variant": "without_odds",
                "predictions": {"consensus": consensus}, "market_predictions": {},
                "prediction_variants": {"without_odds": {"predictions": {"consensus": dict(consensus)},
                                                         "market_predictions": {}, "odds_used": False}},
                "analysis": {"note": note},
            } for m in matches]
        return predict_matches

    def run_main(self, prediction, note, *args):
        with (
            patch("sys.argv", ["predict_today.py", DATE, *args]),
            patch.object(predict_today, "predict_matches", side_effect=self.predict(prediction, note)),
        ):
            predict_today.main()

    def saved(self):
        date_dir = self.reports_dir / DATE
        report = json.loads((date_dir / "predictions_unfinished.json").read_text(encoding="utf-8"))
        analysis = json.loads((date_dir / "analysis.json").read_text(encoding="utf-8"))["matches"]
        return {m["event_id"]: m for m in report["matches"]}, analysis

    def test_event_id_updates_one_match_and_leaves_the_other_untouched(self):
        self.run_main("AWAY", "morning")
        before, analysis_before = self.saved()
        self.assertEqual(sorted(before), [101, 102])

        self.run_main("HOME", "rerun", "--event-id", "101", "--variant", "without_odds")
        after, analysis_after = self.saved()

        self.assertEqual(self.predicted, [[101, 102], [101]])
        self.assertEqual(after[102], before[102])
        self.assertEqual(analysis_after["home102_vs_away102"], analysis_before["home102_vs_away102"])
        self.assertEqual(after[101]["consensus"]["prediction"], "HOME")
        self.assertEqual(analysis_after["home101_vs_away101"], {"note": "rerun"})

    def test_save_restores_other_matches_changed_or_dropped_in_memory(self):
        self.run_main("AWAY", "morning")
        before, _ = self.saved()
        report = predict_today.load_existing_report(DATE)
        predict_today.SELECTED_EVENT_ID = "101"
        report["matches"] = [m for m in report["matches"] if m["event_id"] == 101]
        report["matches"][0]["status"] = "unknown"
        predict_today.save_report(report, DATE)
        after, _ = self.saved()
        self.assertEqual(after[102], before[102])
        self.assertEqual([m for m in after], [101, 102])
        self.assertEqual(after[101]["status"], "unknown")

    def edit_saved(self, change):
        path = self.reports_dir / DATE / "predictions_unfinished.json"
        report = json.loads(path.read_text(encoding="utf-8"))
        change({m.get("event_id") or m["id"]: m for m in report["matches"]})
        path.write_text(json.dumps(report), encoding="utf-8")
        return report

    def test_older_entry_without_event_id_is_updated_not_duplicated(self):
        self.run_main("AWAY", "morning")
        self.edit_saved(lambda matches: matches[101].pop("event_id"))

        self.run_main("HOME", "rerun", "--event-id", "101")
        report = json.loads((self.reports_dir / DATE / "predictions_unfinished.json").read_text(encoding="utf-8"))

        self.assertEqual(sorted(m["event_id"] for m in report["matches"]), [101, 102])
        self.assertEqual(report["summary"]["total_matches"], 2)
        self.assertEqual(next(m for m in report["matches"] if m["event_id"] == 101)["consensus"]["prediction"], "HOME")

    def test_summary_refresh_keeps_the_saved_status_of_other_matches(self):
        self.run_main("AWAY", "morning")
        self.edit_saved(lambda matches: matches[102].update(status="scheduled"))
        before, _ = self.saved()

        self.run_main("HOME", "rerun", "--event-id", "101")
        after, _ = self.saved()

        self.assertEqual(after[102]["status"], "scheduled")
        self.assertEqual(after[102], before[102])

    def test_same_team_names_with_a_different_event_id_stay_a_separate_match(self):
        self.run_main("AWAY", "morning")
        self.edit_saved(lambda matches: matches[102].update(home_team="Home101", away_team="Away101"))
        before, _ = self.saved()

        self.run_main("HOME", "rerun", "--event-id", "101")
        after, _ = self.saved()

        self.assertEqual(sorted(after), [101, 102])
        self.assertEqual(after[102], before[102])
        self.assertEqual(after[101]["consensus"]["prediction"], "HOME")


if __name__ == "__main__":
    unittest.main()
