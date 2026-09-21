import unittest

import numpy as np
import pandas as pd

from sofascore.lstm_model import (
    HAS_TORCH,
    LSTMPredictor,
    _normalization_from_training_partition,
)


class LSTMPreprocessingTests(unittest.TestCase):
    def test_normalization_excludes_chronological_validation_rows(self):
        home = np.zeros((6, 5, 2), dtype=np.float32)
        away = np.ones((6, 5, 2), dtype=np.float32)
        static = np.ones((6, 1), dtype=np.float32)
        home[4:] = 1000
        away[4:] = 1000
        static[4:] = 1000

        normalization = _normalization_from_training_partition(
            home,
            away,
            static,
            np.arange(4),
        )

        np.testing.assert_allclose(normalization["home_mean"], [0, 0])
        np.testing.assert_allclose(normalization["away_mean"], [1, 1])
        np.testing.assert_allclose(normalization["static_mean"], [1])

    @unittest.skipUnless(HAS_TORCH, "PyTorch is not installed")
    def test_static_odds_are_materialized_in_declared_order(self):
        predictor = LSTMPredictor(
            num_classes=2,
            static_feature_names=["odds_yes", "odds_no"],
        )
        frame = pd.DataFrame({
            "odds_no": [2.2, np.nan],
            "odds_yes": [1.7, 1.8],
        })

        values = predictor.build_static_features(frame)

        np.testing.assert_allclose(values, [[1.7, 2.2], [1.8, 0.0]])

    @unittest.skipUnless(HAS_TORCH, "PyTorch is not installed")
    def test_pre_window_history_warms_sequence_without_adding_training_rows(self):
        predictor = LSTMPredictor(num_classes=2)
        history_index = pd.RangeIndex(100, 105)
        history = pd.DataFrame(
            {
                "home_form_avg_points": np.arange(5, dtype=float),
                "away_form_avg_points": np.arange(5, dtype=float) + 10,
            },
            index=history_index,
        )
        history_meta = {
            "date": pd.Series(
                pd.date_range("2026-03-01", periods=5, freq="D").strftime(
                    "%Y-%m-%d"
                ),
                index=history_index,
            ),
            "home_team": pd.Series("Home FC", index=history_index),
            "away_team": pd.Series("Away FC", index=history_index),
        }
        current = pd.DataFrame(
            {
                "home_form_avg_points": [99.0],
                "away_form_avg_points": [199.0],
            },
            index=[200],
        )
        current_meta = {
            "date": pd.Series(["2026-04-01"], index=[200]),
            "home_team": pd.Series(["Home FC"], index=[200]),
            "away_team": pd.Series(["Away FC"], index=[200]),
        }

        home, away, valid = predictor.build_sequences(
            current,
            meta=current_meta,
            history_df=history,
            history_meta=history_meta,
        )

        self.assertEqual(home.shape[0], 1)
        self.assertEqual(away.shape[0], 1)
        self.assertEqual(valid.tolist(), [True])
        np.testing.assert_allclose(home[0, :, 0], np.arange(5, dtype=float))
        np.testing.assert_allclose(away[0, :, 0], np.arange(5, dtype=float) + 10)


if __name__ == "__main__":
    unittest.main()
