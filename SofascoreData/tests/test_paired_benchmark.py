import unittest

import numpy as np
import pandas as pd

from sofascore.predictor import _classification_calibration_bins
from sofascore.paired_benchmark import (
    ODDS_REQUIREMENTS_BY_TARGET,
    build_common_odds_sample,
)
from train_models import _build_paired_training_sample


class PairedBenchmarkTests(unittest.TestCase):
    def test_all_complete_benchmark_targets_require_their_own_odds(self):
        self.assertEqual(set(ODDS_REQUIREMENTS_BY_TARGET), {
            "result",
            "btts",
            "over_1_5",
            "over_2_5",
            "corners_over_8_5",
            "corners_over_10_5",
            "cards_over_3_5",
            "cards_over_4_5",
            "total_goals",
            "total_corners",
            "total_cards",
        })
        self.assertEqual(
            ODDS_REQUIREMENTS_BY_TARGET["over_1_5"],
            ("odds_over_1_5", "odds_under_1_5", "odds_over_1_5_prob"),
        )
        self.assertEqual(
            ODDS_REQUIREMENTS_BY_TARGET["cards_over_3_5"],
            (
                "odds_cards_over_3_5",
                "odds_cards_under_3_5",
                "odds_cards_over_3_5_prob",
            ),
        )
        self.assertEqual(
            ODDS_REQUIREMENTS_BY_TARGET["total_corners"],
            (
                "odds_corners_over_8_5",
                "odds_corners_under_8_5",
                "odds_corners_over_8_5_prob",
                "odds_corners_over_10_5",
                "odds_corners_under_10_5",
                "odds_corners_over_10_5_prob",
            ),
        )

    def test_common_sample_keeps_only_complete_positive_base_odds(self):
        dataframe = pd.DataFrame({
            "event_id": [1, 2, 3],
            "date": ["2026-01-01", "2026-01-02", "2026-01-03"],
            "label_result_int": [0, 1, 2],
            "odds_home_win": [2.0, None, 1.8],
            "odds_draw": [3.0, 3.1, 0.0],
            "odds_away_win": [4.0, 2.4, 4.5],
        })

        filtered, metadata = build_common_odds_sample(dataframe)

        self.assertEqual(filtered["event_id"].tolist(), [1])
        self.assertEqual(metadata["rows_before"], 3)
        self.assertEqual(metadata["rows"], 1)
        self.assertEqual(metadata["rows_removed"], 2)
        self.assertEqual(len(metadata["sample_hash"]), 64)

    def test_common_sample_hash_is_stable_for_identical_rows(self):
        dataframe = pd.DataFrame({
            "event_id": [1, 2],
            "date": ["2026-01-01", "2026-01-02"],
            "label_result_int": [0, 2],
            "odds_home_win": [2.0, 1.8],
            "odds_draw": [3.0, 3.2],
            "odds_away_win": [4.0, 4.5],
        })

        _, first = build_common_odds_sample(dataframe)
        _, second = build_common_odds_sample(dataframe.copy())

        self.assertEqual(first["sample_hash"], second["sample_hash"])

    def test_target_sample_uses_matching_btts_odds(self):
        dataframe = pd.DataFrame({
            "event_id": [1, 2],
            "date": ["2026-01-01", "2026-01-02"],
            "odds_btts_yes": [1.9, 0.0],
            "odds_btts_no": [1.9, 2.0],
            "odds_btts_prob": [0.5263, 0.0],
            "odds_home_win": [2.0, 2.0],
            "odds_draw": [3.0, 3.0],
            "odds_away_win": [4.0, 4.0],
        })

        filtered, metadata = build_common_odds_sample(
            dataframe,
            required_columns=ODDS_REQUIREMENTS_BY_TARGET["btts"],
        )

        self.assertEqual(filtered["event_id"].tolist(), [1])
        self.assertEqual(
            metadata["required_columns"],
            list(ODDS_REQUIREMENTS_BY_TARGET["btts"]),
        )

    def test_single_lineup_variant_can_resume_on_paired_sample(self):
        dataframe = pd.DataFrame({
            "event_id": [1, 2, 3],
            "date": ["2026-01-01", "2026-01-02", "2026-01-03"],
            "label_result_int": [0, 1, 2],
            "confirmed_lineup_available": [1, 0, 1],
            "odds_home_win": [2.0, 2.1, None],
            "odds_draw": [3.0, 3.1, 3.2],
            "odds_away_win": [4.0, 4.1, 4.2],
            "odds_home_prob": [0.5, 0.4762, 0.0],
            "odds_draw_prob": [0.3333, 0.3226, 0.3125],
            "odds_away_prob": [0.25, 0.2439, 0.2381],
            "odds_overround": [1.0833, 1.0427, 0.0],
        })

        filtered, metadata, lineup_sample = _build_paired_training_sample(
            dataframe,
            "with_odds_lineup",
        )

        self.assertEqual(filtered["event_id"].tolist(), [1])
        self.assertEqual(lineup_sample["rows"], 2)
        self.assertEqual(metadata["rows"], 1)
        self.assertEqual(metadata["policy"], "confirmed_lineup_and_common_odds")

    def test_calibration_bins_preserve_all_test_rows(self):
        y_true = np.array([0, 1, 2, 0])
        probabilities = np.array([
            [0.8, 0.1, 0.1],
            [0.2, 0.5, 0.3],
            [0.1, 0.2, 0.7],
            [0.4, 0.3, 0.3],
        ])

        bins = _classification_calibration_bins(
            y_true,
            probabilities,
            [0, 1, 2],
            n_bins=5,
        )

        self.assertEqual(sum(row["count"] for row in bins["top_label"]), 4)
        for rows in bins["per_class"].values():
            self.assertEqual(sum(row["count"] for row in rows), 4)


if __name__ == "__main__":
    unittest.main()
