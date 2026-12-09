import unittest
from unittest.mock import patch

import predict_today

from predict_today import (
    _actual_fields_from_match,
    _agreement_strength,
    _dedupe_source_matches,
    _get_missing_odds_features,
    _get_missing_runtime_inputs,
    _has_confirmed_lineup_features,
    _matches_with_source_season,
    _model_release_summary,
    _match_requires_result_refresh,
    _predict_variant_targets,
    _prediction_quality_summary,
    _raw_match_to_match_data,
    _serialize_result_prediction_data,
    _split_target_predictions,
    compute_features_for_upcoming,
    refresh_report_lineup_predictions,
)
from sofascore.utils import extract_match_data


def artifact(artifact_id, variant="without_odds"):
    return {
        "schema_version": 1,
        "artifact_id": artifact_id,
        "variant": variant,
    }


def match_with_artifact(artifact_id):
    return {
        "prediction_variants": {
            "without_odds": {
                "artifact": artifact(artifact_id),
            }
        }
    }


class PredictionContractTests(unittest.TestCase):
    def test_repredict_no_report_does_not_write_report(self):
        existing_report = {
            "date": "2026-08-02",
            "matches": [],
        }
        prediction_results = [{
            "match": {
                "home": "Home",
                "away": "Away",
                "date": "2026-08-02",
            },
        }]

        with (
            patch("sys.argv", [
                "predict_today.py",
                "2026-08-02",
                "--repredict",
                "--no-report",
            ]),
            patch.object(
                predict_today,
                "_sync_local_finished_international_team_history",
                return_value=0,
            ),
            patch.object(predict_today, "load_existing_report", return_value=existing_report),
            patch.object(
                predict_today,
                "find_matches_for_date",
                return_value=[prediction_results[0]["match"]],
            ),
            patch.object(predict_today, "load_models", return_value={}),
            patch.object(predict_today, "predict_matches", return_value=prediction_results),
            patch.object(predict_today, "save_report") as save_report,
        ):
            predict_today.main()

        save_report.assert_not_called()

    def test_consistent_snapshot_uses_one_artifact_per_variant(self):
        summary = _model_release_summary([
            match_with_artifact("model-a"),
            match_with_artifact("model-a"),
        ])

        self.assertEqual(summary["status"], "consistent")
        self.assertTrue(summary["snapshot_id"].startswith("snapshot-"))
        self.assertEqual(
            summary["variants"]["without_odds"]["artifact_ids"],
            ["model-a"],
        )

    def test_mixed_snapshot_detects_multiple_artifacts(self):
        summary = _model_release_summary([
            match_with_artifact("model-a"),
            match_with_artifact("model-b"),
        ])

        self.assertEqual(summary["status"], "mixed")
        self.assertEqual(
            summary["variants"]["without_odds"]["artifact_ids"],
            ["model-a", "model-b"],
        )

    def test_legacy_snapshot_detects_missing_contract(self):
        summary = _model_release_summary([
            {"prediction_variants": {"without_odds": {}}},
        ])

        self.assertEqual(summary["status"], "legacy")
        self.assertEqual(
            summary["variants"]["without_odds"]["missing_contracts"],
            1,
        )

    def test_partial_legacy_snapshot_is_mixed(self):
        summary = _model_release_summary([{
            "prediction_variants": {
                "without_odds": {"artifact": artifact("model-a")},
                "with_odds": {},
            }
        }])

        self.assertEqual(summary["status"], "mixed")
        self.assertEqual(summary["variants"]["with_odds"]["status"], "legacy")

    def test_contract_assigned_to_wrong_variant_is_mixed(self):
        summary = _model_release_summary([{
            "prediction_variants": {
                "with_odds": {
                    "artifact": artifact("model-a", variant="without_odds"),
                }
            }
        }])

        self.assertEqual(summary["status"], "mixed")
        self.assertEqual(summary["variants"]["with_odds"]["invalid_contracts"], 1)

    def test_serialization_preserves_compact_artifact_contract(self):
        payload = _serialize_result_prediction_data({
            "default_prediction_variant": "without_odds",
            "predictions": {},
            "market_predictions": {},
            "prediction_variants": {
                "without_odds": {
                    "predictions": {},
                    "market_predictions": {},
                    "odds_used": False,
                    "artifact": {
                        **artifact("model-a"),
                        "artifact": "C:/private/model.pkl",
                    },
                    "model_context_by_target": {
                        "result": "confirmed_lineup",
                    },
                    "model_artifacts_by_target": {
                        "result": {
                            **artifact("lineup-model", variant="without_odds_lineup"),
                            "artifact": "C:/private/lineup-model.pkl",
                        },
                    },
                    "lineup_model_used": True,
                }
            },
        }, None)

        variant = payload["prediction_variants"]["without_odds"]
        serialized = variant["artifact"]
        self.assertEqual(serialized["artifact_id"], "model-a")
        self.assertNotIn("artifact", serialized)
        self.assertTrue(variant["lineup_model_used"])
        self.assertEqual(
            variant["model_context_by_target"]["result"],
            "confirmed_lineup",
        )
        lineup_artifact = variant["model_artifacts_by_target"]["result"]
        self.assertEqual(lineup_artifact["artifact_id"], "lineup-model")
        self.assertNotIn("artifact", lineup_artifact)


class MarketConsistencyTests(unittest.TestCase):
    def test_agreement_strength_parses_fraction_as_percentage(self):
        self.assertEqual(_agreement_strength({"agreement": "9/20"}), 45.0)
        self.assertEqual(_agreement_strength({"agreement_pct": 72.5}), 72.5)

    def test_threshold_consistency_uses_numeric_agreement(self):
        split = _split_target_predictions({
            "result": {},
            "over_1_5": {
                "consensus": {
                    "prediction": "UNDER",
                    "agreement": "9/20",
                    "avg_probabilities": {"OVER": 40, "UNDER": 60},
                }
            },
            "over_2_5": {
                "consensus": {
                    "prediction": "OVER",
                    "agreement": "10/20",
                    "avg_probabilities": {"OVER": 55, "UNDER": 45},
                }
            },
        })

        lower = split["market_predictions"]["over_1_5"]["consensus"]
        higher = split["market_predictions"]["over_2_5"]["consensus"]
        self.assertEqual(lower["prediction"], "OVER")
        self.assertTrue(lower["consistency_adjusted"])
        self.assertLessEqual(higher["avg_probabilities"]["OVER"], lower["avg_probabilities"]["OVER"])


class PredictionQualitySummaryTests(unittest.TestCase):
    def test_summarizes_quality_separately_for_each_variant(self):
        complete = {
            "status": "complete",
            "feature_count": 4,
            "usable_feature_count": 4,
            "defaulted_feature_count": 0,
            "coverage_pct": 100.0,
            "missing_features": [],
            "invalid_features": [],
        }
        degraded = {
            "status": "degraded",
            "feature_count": 4,
            "usable_feature_count": 3,
            "defaulted_feature_count": 1,
            "coverage_pct": 75.0,
            "missing_features": ["home_form_points"],
            "invalid_features": [],
        }
        summary = _prediction_quality_summary([{
            "id": "match-1",
            "prediction_variants": {
                "without_odds": {
                    "consensus": {"input_quality": complete},
                    "market_predictions": {
                        "btts": {"consensus": {"input_quality": degraded}},
                    },
                },
                "with_odds": {
                    "consensus": {},
                    "market_predictions": {},
                },
            },
        }])

        without_odds = summary["variants"]["without_odds"]
        with_odds = summary["variants"]["with_odds"]
        self.assertEqual(summary["status"], "degraded")
        self.assertEqual(without_odds["status"], "degraded")
        self.assertEqual(without_odds["coverage_pct"], 87.5)
        self.assertEqual(without_odds["missing_feature_counts"], {"home_form_points": 1})
        self.assertEqual(with_odds["status"], "legacy")
        self.assertEqual(with_odds["missing_quality_targets"], 1)


class PredictionInputContractTests(unittest.TestCase):
    def test_finished_match_without_event_details_requires_backfill(self):
        match = {
            "event_id": 16316943,
            "status": "finished",
            "home_score": 1,
            "away_score": 0,
        }

        self.assertTrue(_match_requires_result_refresh(match, "league"))

        match["match_events_collected"] = True
        self.assertTrue(_match_requires_result_refresh(match, "league"))

        match["match_lineups_checked"] = True
        self.assertTrue(_match_requires_result_refresh(match, "league"))

        match["match_statistics_checked"] = True
        self.assertFalse(_match_requires_result_refresh(match, "league"))

    def test_finished_match_without_event_id_does_not_loop_forever(self):
        match = {
            "status": "finished",
            "home_score": 1,
            "away_score": 0,
        }

        self.assertFalse(_match_requires_result_refresh(match, "league"))

    def test_actual_fields_include_settlement_statistics(self):
        fields = _actual_fields_from_match({
            "status": "finished",
            "result": "H",
            "score": "2-1",
            "total_cards": 5,
            "total_corners": 9,
        })

        self.assertEqual(fields["actual_cards"], 5)
        self.assertEqual(fields["actual_corners"], 9)

    def test_penalty_shootout_keeps_draw_for_1x2_and_winner_metadata(self):
        match = {
            "event_id": 10,
            "home_team": "Home",
            "away_team": "Away",
            "home_score": 5,
            "away_score": 4,
            "home_score_pen": 4,
            "away_score_pen": 3,
            "status": "finished",
        }

        converted = _raw_match_to_match_data(
            match,
            "international",
            "fifa",
            "world_cup",
        )

        self.assertEqual(converted["result"], "D")
        self.assertEqual(converted["score"], "1-1")
        self.assertEqual(converted["penalty_score"], "4-3")
        self.assertTrue(converted["decided_by_penalties"])

    def test_file_metadata_fills_missing_match_season(self):
        rows = _matches_with_source_season({
            "metadata": {"season": "World Cup 2026"},
            "matches": [{"event_id": 20, "home_team": "A", "away_team": "B"}],
        })

        self.assertEqual(rows[0]["season"], "World Cup 2026")

    def test_synthetic_scheduled_label_is_not_used_as_season(self):
        rows = _matches_with_source_season({
            "metadata": {"season": "Scheduled 2026-07-18"},
            "matches": [{"event_id": 21, "home_team": "A", "away_team": "B"}],
        })

        self.assertNotIn("season", rows[0])

    def test_deduplication_enriches_existing_match_with_season(self):
        rows = _dedupe_source_matches([
            {"event_id": 30, "home_team": "A", "away_team": "B"},
            {
                "event_id": 30,
                "home_team": "A",
                "away_team": "B",
                "season": "World Cup 2026",
            },
        ])

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["season"], "World Cup 2026")

    def test_live_features_keep_table_inside_current_season(self):
        history = [
            {
                "event_id": 31,
                "date": "2022-06-01",
                "status": "finished",
                "season": "World Cup 2022",
                "home_team": "A",
                "away_team": "C",
                "home_score": 3,
                "away_score": 0,
            },
            {
                "event_id": 32,
                "date": "2026-06-01",
                "status": "finished",
                "season": "World Cup 2026",
                "home_team": "A",
                "away_team": "D",
                "home_score": 1,
                "away_score": 1,
            },
        ]
        features = compute_features_for_upcoming(
            {
                "event_id": 33,
                "date": "2026-07-01",
                "season": "World Cup 2026",
                "home": "A",
                "away": "B",
            },
            history,
            team_history_matches=history,
        )

        self.assertEqual(features["season"], "World Cup 2026")
        self.assertEqual(features["home_table_points"], 1)

    def test_renamed_team_keeps_form_and_h2h_by_team_id(self):
        def played(event_id, date, home, home_id, away, away_id, home_score, away_score):
            return {
                "event_id": event_id, "date": date, "status": "finished", "season": "25/26",
                "home_team": home, "home_team_id": home_id,
                "away_team": away, "away_team_id": away_id,
                "home_score": home_score, "away_score": away_score,
            }

        history = [
            played(1, "2026-03-01", "Cracovia", 4901, "Pogoń Szczecin", 4902, 2, 0),
            played(2, "2026-04-01", "Pogoń Szczecin", 4902, "Cracovia", 4901, 1, 1),
            played(3, "2026-05-01", "Cracovia", 4901, "Legia", 4903, 3, 1),
            played(4, "2026-07-25", "KS Cracovia", 4901, "Legia", 4903, 0, 0),
            played(5, "2026-05-02", "Cracovia", 7777, "Legia", 4903, 0, 4),
        ]
        upcoming = {
            "event_id": 6, "date": "2026-08-03", "season": "26/27",
            "home": "KS Cracovia", "home_team_id": 4901,
            "away": "Pogoń Szczecin", "away_team_id": 4902,
        }

        features = compute_features_for_upcoming(upcoming, history, team_history_matches=history)

        self.assertEqual(features["home_team"], "KS Cracovia")
        self.assertEqual(features["home_form10_matches"], 4)
        self.assertEqual(features["home_form10_goals_for"], 6)
        self.assertEqual(features["h2h_matches"], 2)
        self.assertEqual(features["away_form10_matches"], 2)
        self.assertEqual(history[0]["home_team"], "Cracovia")

    def test_other_team_with_same_current_name_stays_separate(self):
        def played(event_id, date, home, home_id, away, away_id, home_score, away_score):
            return {
                "event_id": event_id, "date": date, "status": "finished", "season": "26/27",
                "home_team": home, "home_team_id": home_id,
                "away_team": away, "away_team_id": away_id,
                "home_score": home_score, "away_score": away_score,
            }

        history = [
            played(1, "2026-07-25", "KS Cracovia", 4901, "Legia", 4903, 2, 0),
            played(2, "2026-07-26", "KS Cracovia", 7777, "Pogoń Szczecin", 4902, 9, 0),
        ]
        upcoming = {
            "event_id": 3, "date": "2026-08-03", "season": "26/27",
            "home": "KS Cracovia", "home_team_id": 4901,
            "away": "Pogoń Szczecin", "away_team_id": 4902,
        }

        features = compute_features_for_upcoming(upcoming, history, team_history_matches=history)
        distinct = [history[0], {**history[1], "home_team": "Other club"}]
        expected = compute_features_for_upcoming(upcoming, distinct, team_history_matches=distinct)

        self.assertEqual(features["home_team"], "KS Cracovia")
        self.assertEqual(features["home_form10_matches"], 1)
        self.assertEqual(features["home_form10_goals_for"], 2)
        self.assertEqual(features["h2h_matches"], 0)
        self.assertEqual(features["home_table_matches"], 1)
        self.assertEqual(features["home_elo"], expected["home_elo"])
        self.assertEqual(history[1]["home_team"], "KS Cracovia")

    def test_odds_requirements_follow_target_artifact_features(self):
        class Predictor:
            feature_columns = []
            feature_columns_by_target = {
                "result": ["home_form_points", "odds_home_prob"],
                "over_2_5": ["home_form_goals", "odds_over_2_5_prob"],
                "btts": ["home_form_goals"],
            }

        base_odds = {
            "odds_home_win": 2.0,
            "odds_draw": 3.2,
            "odds_away_win": 4.1,
        }

        self.assertEqual(
            _get_missing_odds_features(base_odds, Predictor(), "result"),
            [],
        )
        self.assertEqual(
            _get_missing_odds_features(
                {**base_odds, "odds_over_2_5": 1.8},
                Predictor(),
                "over_2_5",
            ),
            ["odds_under_2_5"],
        )
        self.assertEqual(
            _get_missing_odds_features({}, Predictor(), "btts"),
            [],
        )

    def test_lineup_feature_set_requires_confirmed_lineups_at_runtime(self):
        class Predictor:
            feature_sets_by_target = {
                "result": "lineup_available",
                "btts": "pre_match_safe",
            }

        match = {"event_id": 50}
        lineups = {
            "50": {
                "confirmed": True,
                "home": {"starters": [{"id": i} for i in range(1, 12)]},
                "away": {"starters": [{"id": i} for i in range(12, 23)]},
            }
        }

        self.assertFalse(_has_confirmed_lineup_features(match, None, {"1": {}}))
        self.assertFalse(_has_confirmed_lineup_features(match, lineups, None))
        self.assertTrue(_has_confirmed_lineup_features(match, lineups, {"1": {}}))
        lineups["50"]["confirmed"] = False
        self.assertFalse(_has_confirmed_lineup_features(match, lineups, {"1": {}}))
        lineups["50"]["confirmed"] = True
        lineups["50"]["away"]["starters"].pop()
        self.assertFalse(_has_confirmed_lineup_features(match, lineups, {"1": {}}))
        self.assertEqual(
            _get_missing_runtime_inputs(Predictor(), "result", False),
            ["confirmed_lineups"],
        )
        self.assertEqual(
            _get_missing_runtime_inputs(Predictor(), "result", True),
            [],
        )
        self.assertEqual(
            _get_missing_runtime_inputs(Predictor(), "btts", False),
            [],
        )

    def test_lineup_predictor_is_used_only_with_confirmed_context(self):
        class Predictor:
            def __init__(self, feature_set, prediction, fail=False):
                self.models = {"result": {"model": object()}}
                self.feature_sets_by_target = {"result": feature_set}
                self.feature_columns_by_target = {"result": []}
                self.feature_columns = []
                self.artifact_manifest = {}
                self.artifact_path = None
                self.prediction = prediction
                self.fail = fail
                self.calls = 0

            def predict_match_all_models(self, _features, _target):
                self.calls += 1
                if self.fail:
                    raise RuntimeError("lineup candidate failed")
                return {"consensus": {"prediction": self.prediction}}

        base = Predictor("pre_match_safe", "HOME")
        lineup = Predictor("lineup_available", "AWAY")
        base.lineup_predictor = lineup

        bundle = _predict_variant_targets(
            {},
            {"home": "A", "away": "B", "date": "2026-08-09"},
            base,
            "without_odds",
            confirmed_lineup_features=True,
        )

        self.assertEqual(bundle["predictions"]["result"]["consensus"]["prediction"], "AWAY")
        self.assertEqual(bundle["model_context_by_target"]["result"], "confirmed_lineup")
        self.assertTrue(bundle["lineup_model_used"])
        self.assertEqual(lineup.calls, 1)
        self.assertEqual(base.calls, 0)

        bundle = _predict_variant_targets(
            {},
            {"home": "A", "away": "B", "date": "2026-08-09"},
            base,
            "without_odds",
            confirmed_lineup_features=False,
        )

        self.assertEqual(bundle["predictions"]["result"]["consensus"]["prediction"], "HOME")
        self.assertEqual(bundle["model_context_by_target"]["result"], "baseline")
        self.assertFalse(bundle["lineup_model_used"])
        self.assertEqual(lineup.calls, 1)
        self.assertEqual(base.calls, 1)

    def test_lineup_prediction_failure_falls_back_to_backend_v2(self):
        class Predictor:
            def __init__(self, feature_set, fail=False):
                self.models = {"result": {"model": object()}}
                self.feature_sets_by_target = {"result": feature_set}
                self.feature_columns_by_target = {"result": []}
                self.feature_columns = []
                self.artifact_manifest = {}
                self.artifact_path = None
                self.fail = fail
                self.calls = 0

            def predict_match_all_models(self, _features, _target):
                self.calls += 1
                if self.fail:
                    raise RuntimeError("lineup candidate failed")
                return {"consensus": {"prediction": "HOME"}}

        base = Predictor("pre_match_safe")
        lineup = Predictor("lineup_available", fail=True)
        base.lineup_predictor = lineup

        bundle = _predict_variant_targets(
            {},
            {"home": "A", "away": "B", "date": "2026-08-09"},
            base,
            "without_odds",
            confirmed_lineup_features=True,
        )

        self.assertEqual(bundle["predictions"]["result"]["consensus"]["prediction"], "HOME")
        self.assertEqual(bundle["model_context_by_target"]["result"], "baseline_fallback")
        self.assertFalse(bundle["lineup_model_used"])
        self.assertEqual(lineup.calls, 1)
        self.assertEqual(base.calls, 1)

    def test_sofascore_event_exposes_real_season_name(self):
        event = {
            "id": 40,
            "startTimestamp": 1784332800,
            "status": {"type": "notstarted"},
            "season": {"name": "World Cup 2026"},
            "homeTeam": {"id": 1, "name": "A"},
            "awayTeam": {"id": 2, "name": "B"},
            "homeScore": {},
            "awayScore": {},
        }

        extracted = extract_match_data(event)
        self.assertEqual(extracted["season"], "World Cup 2026")
        self.assertEqual(extracted["start_timestamp"], 1784332800)


class LineupRefreshContractTests(unittest.TestCase):
    @staticmethod
    def _lineup(starters_per_side=11):
        starters = [
            {'player': {'id': player_id}}
            for player_id in range(starters_per_side)
        ]
        return {
            'confirmed': True,
            'home': {'starters': starters},
            'away': {'starters': starters},
        }

    @staticmethod
    def _prediction_result(source_match):
        consensus = {
            'prediction': 'HOME',
            'agreement': '1/1',
            'agreement_pct': 100,
            'avg_probabilities': {'HOME': 60, 'DRAW': 20, 'AWAY': 20},
        }
        return {
            'match': source_match,
            'default_prediction_variant': 'without_odds',
            'predictions': {'consensus': consensus},
            'market_predictions': {},
            'prediction_variants': {
                'without_odds': {
                    'predictions': {'consensus': consensus},
                    'market_predictions': {},
                    'odds_used': False,
                    'model_context_by_target': {'result': 'confirmed_lineup'},
                    'lineup_model_used': True,
                },
            },
        }

    def test_refresh_updates_only_future_upcoming_match(self):
        sentinel = {'sentinel': True}
        report = {
            'matches': [
                {'event_id': 1, 'status': 'upcoming'},
                {'event_id': 2, 'status': 'inprogress', 'predictions': sentinel},
                {'event_id': 3, 'status': 'finished', 'predictions': sentinel},
                {'event_id': 4, 'status': 'upcoming', 'predictions': sentinel},
            ],
        }
        source_matches = [
            {
                'event_id': 1,
                'status': 'upcoming',
                'start_timestamp': 1100,
                'home': 'A',
                'away': 'B',
                'match_lineups': self._lineup(),
            },
            {
                'event_id': 2,
                'status': 'inprogress',
                'start_timestamp': 900,
                'home': 'A',
                'away': 'B',
                'match_lineups': self._lineup(),
            },
            {
                'event_id': 3,
                'status': 'finished',
                'start_timestamp': 800,
                'home': 'A',
                'away': 'B',
                'match_lineups': self._lineup(),
            },
            {
                'event_id': 4,
                'status': 'upcoming',
                'start_timestamp': 999,
                'home': 'A',
                'away': 'B',
                'match_lineups': self._lineup(),
            },
        ]

        with patch.object(
            predict_today,
            'predict_matches',
            return_value=[self._prediction_result(source_matches[0])],
        ) as predict_matches:
            updated = refresh_report_lineup_predictions(
                report,
                source_matches,
                {},
                now_timestamp=1000,
            )

        self.assertEqual(updated, 1)
        predict_matches.assert_called_once()
        refreshed_variant = report['matches'][0]['prediction_variants']['without_odds']
        self.assertTrue(refreshed_variant['lineup_model_used'])
        self.assertEqual(
            refreshed_variant['model_context_by_target']['result'],
            'confirmed_lineup',
        )
        self.assertIs(report['matches'][1]['predictions'], sentinel)
        self.assertIs(report['matches'][2]['predictions'], sentinel)
        self.assertIs(report['matches'][3]['predictions'], sentinel)

    def test_refresh_is_idempotent_after_lineup_model_was_used(self):
        report = {
            'matches': [{
                'event_id': 1,
                'status': 'upcoming',
                'prediction_variants': {
                    'without_odds': {
                        'model_context_by_target': {'result': 'confirmed_lineup'},
                        'lineup_model_used': True,
                    },
                },
            }],
        }
        source_matches = [{
            'event_id': 1,
            'status': 'upcoming',
            'start_timestamp': 1100,
            'home': 'A',
            'away': 'B',
            'match_lineups': self._lineup(),
        }]

        with patch.object(predict_today, 'predict_matches') as predict_matches:
            updated = refresh_report_lineup_predictions(
                report,
                source_matches,
                {},
                now_timestamp=1000,
            )

        self.assertEqual(updated, 0)
        predict_matches.assert_not_called()

    def test_refresh_requires_complete_confirmed_elevens(self):
        report = {'matches': [{'event_id': 1, 'status': 'upcoming'}]}
        source_matches = [{
            'event_id': 1,
            'status': 'upcoming',
            'start_timestamp': 1100,
            'home': 'A',
            'away': 'B',
            'match_lineups': self._lineup(starters_per_side=10),
        }]

        with patch.object(predict_today, 'predict_matches') as predict_matches:
            updated = refresh_report_lineup_predictions(
                report,
                source_matches,
                {},
                now_timestamp=1000,
            )

        self.assertEqual(updated, 0)
        predict_matches.assert_not_called()

    def test_refresh_keeps_existing_prediction_when_lineup_models_fall_back(self):
        previous_predictions = {'sentinel': True}
        report = {
            'matches': [{
                'event_id': 1,
                'status': 'upcoming',
                'predictions': previous_predictions,
            }],
        }
        source_match = {
            'event_id': 1,
            'status': 'upcoming',
            'start_timestamp': 1100,
            'home': 'A',
            'away': 'B',
            'match_lineups': self._lineup(),
        }
        result = self._prediction_result(source_match)
        result['prediction_variants']['without_odds'].update({
            'model_context_by_target': {'result': 'baseline_fallback'},
            'lineup_model_used': False,
        })

        with patch.object(
            predict_today,
            'predict_matches',
            return_value=[result],
        ):
            updated = refresh_report_lineup_predictions(
                report,
                [source_match],
                {},
                now_timestamp=1000,
            )

        self.assertEqual(updated, 0)
        self.assertIs(report['matches'][0]['predictions'], previous_predictions)

if __name__ == "__main__":
    unittest.main()
