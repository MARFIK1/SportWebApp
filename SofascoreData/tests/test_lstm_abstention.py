import unittest

import numpy as np

from sofascore.lstm_model import SEQ_LEN
from sofascore.predictor import (
    LSTM_BENCHMARK_ONLY,
    LSTM_INSUFFICIENT_ROW_HISTORY,
    UniversalPredictor,
)


class FakeLSTM:
    _fitted = True

    def __init__(self, team_history):
        self.team_history = team_history

    def predict_single(self, features):
        return np.array([0.2, 0.3, 0.5])


def history(count):
    return [(f"2026-07-{day:02d}", None) for day in range(1, count + 1)]


class LSTMAbstentionTests(unittest.TestCase):
    def predictor_with_lstm(self, model_data):
        predictor = UniversalPredictor(".")
        predictor.models = {"result": {"LSTM": model_data}}
        predictor.trained = True
        return predictor

    def predict(self, model_data):
        features = {"home_team": "KS Cracovia", "away_team": "Pogoń Szczecin", "date": "2026-08-03"}
        return self.predictor_with_lstm(model_data).predict_match(features, "LSTM", "result")

    def test_deployment_lstm_without_team_history_abstains(self):
        deployment = FakeLSTM({"Cracovia": history(SEQ_LEN), "Pogoń Szczecin": history(SEQ_LEN)})

        result = self.predict({"type": "lstm", "model": FakeLSTM({}), "deployment_model": deployment})

        self.assertTrue(result["abstained"])
        self.assertEqual(result["abstain_reason"], LSTM_INSUFFICIENT_ROW_HISTORY)

    def test_deployment_lstm_with_team_history_votes(self):
        deployment = FakeLSTM({"KS Cracovia": history(SEQ_LEN), "Pogoń Szczecin": history(SEQ_LEN)})

        result = self.predict({"type": "lstm", "model": FakeLSTM({}), "deployment_model": deployment})

        self.assertNotIn("abstained", result)
        self.assertEqual(result["prediction"], "AWAY")

    def test_benchmark_only_lstm_abstains(self):
        benchmark = FakeLSTM({"KS Cracovia": history(SEQ_LEN), "Pogoń Szczecin": history(SEQ_LEN)})

        result = self.predict({"type": "lstm", "model": benchmark})

        self.assertTrue(result["abstained"])
        self.assertEqual(result["abstain_reason"], LSTM_BENCHMARK_ONLY)

    def test_consensus_skips_abstained_model_in_votes_and_plain_average(self):
        predictor = UniversalPredictor(".")
        predictor.models = {"btts": {"A": {}, "B": {}, "LSTM": {}}}
        predictor.trained = True
        outputs = {
            "A": {"prediction": "YES", "prediction_int": 1, "probabilities": {"NO": 30.0, "YES": 70.0}},
            "B": {"prediction": "YES", "prediction_int": 1, "probabilities": {"NO": 40.0, "YES": 60.0}},
            "LSTM": {
                "prediction": "NO", "prediction_int": 0, "probabilities": {"NO": 50.0, "YES": 50.0},
                "abstained": True, "abstain_reason": LSTM_INSUFFICIENT_ROW_HISTORY,
            },
        }
        predictor.predict_match = lambda _features, name, _target: dict(outputs[name])

        predictions = predictor.predict_match_all_models({}, "btts")
        consensus = predictions["consensus"]

        self.assertEqual(consensus["agreement"], "2/2")
        self.assertEqual(consensus["votes"], {"YES": 2, "NO": 0})
        self.assertEqual(consensus["avg_probabilities"], {"NO": 35.0, "YES": 65.0})
        self.assertEqual(consensus["abstained_models"], ["LSTM"])
        self.assertTrue(predictions["LSTM"]["abstained"])


class AbstainedReportTests(unittest.TestCase):
    def test_report_skips_abstained_lstm_for_1x2_btts_and_model_accuracy(self):
        import predict_today

        abstained = {"abstained": True, "abstain_reason": LSTM_INSUFFICIENT_ROW_HISTORY}
        preds = {
            "LightGBM": {"prediction": "HOME", "prediction_int": 0, "confidence": 50.0,
                         "probabilities": {"HOME": 50.0, "DRAW": 25.0, "AWAY": 25.0}},
            "LSTM": {"prediction": "HOME", "prediction_int": 0, "confidence": 33.3,
                     "probabilities": {"HOME": 33.3, "DRAW": 33.3, "AWAY": 33.3}, **abstained},
            "consensus": {"prediction": "HOME", "agreement": "1/1", "agreement_pct": 100.0,
                          "votes": {"HOME": 1, "DRAW": 0, "AWAY": 0},
                          "avg_probabilities": {"HOME": 50.0, "DRAW": 25.0, "AWAY": 25.0},
                          "abstained_models": ["LSTM"]},
        }
        markets = {
            "btts": {
                "LightGBM": {"prediction": "YES", "probabilities": {"NO": 40.0, "YES": 60.0}},
                "LSTM": {"prediction": "NO", "probabilities": {"NO": 50.0, "YES": 50.0}, **abstained},
                "consensus": {"prediction": "YES", "agreement": "1/1", "agreement_pct": 100.0,
                              "avg_probabilities": {"NO": 40.0, "YES": 60.0}, "abstained_models": ["LSTM"]},
            },
        }

        payload = predict_today._serialize_prediction_bundle(preds, markets, "HOME")

        self.assertEqual(sorted(payload["predictions"]), ["LightGBM"])
        self.assertEqual(payload["consensus"]["abstained_models"], ["LSTM"])
        self.assertEqual(sorted(payload["market_predictions"]["btts"]["models"]), ["LightGBM"])
        self.assertEqual(payload["market_predictions"]["btts"]["consensus"]["abstained_models"], ["LSTM"])

        match = {"status": "finished", "actual_result": "HOME", **payload}
        accuracy = predict_today.calculate_model_accuracy([match])
        self.assertNotIn("LSTM", accuracy)
        self.assertEqual(accuracy["LightGBM"]["total"], 1)


if __name__ == "__main__":
    unittest.main()
