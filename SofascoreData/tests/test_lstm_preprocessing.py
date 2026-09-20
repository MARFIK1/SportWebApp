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


if __name__ == "__main__":
    unittest.main()
