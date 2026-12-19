import copy
import json
import sys
import unittest
from collections import Counter
from contextlib import redirect_stdout
from datetime import datetime, timezone
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import predict_today
from sofascore.forecast_history import settle_prematch_result


SHARED = json.loads(
    (Path(__file__).parent / 'fixtures' / 'prematch_accuracy_cases.json').read_text(encoding='utf-8')
)
DATE = SHARED['date']
FLOW_DATE = '2999-01-01'
NEW_DATE = '2999-01-03'
KICKOFF = datetime.fromisoformat(FLOW_DATE + 'T15:00:00+00:00').timestamp()


def shared_matches():
    return [
        {**copy.deepcopy(SHARED['defaults']), 'id': f'case-{index}', 'event_id': 1000 + index, **copy.deepcopy(case['match'])}
        for index, case in enumerate(SHARED['cases'])
    ]


def stats(correct, total):
    return {
        'correct': correct,
        'incorrect': total - correct,
        'total': total,
        'accuracy_pct': round(100 * correct / total, 1),
    }


def expected_accuracy():
    outcomes = {}
    for case in SHARED['cases']:
        settled = {**case.get('models', {}), **({'consensus': case['outcome']} if case['outcome'] else {})}
        for name, outcome in settled.items():
            outcomes.setdefault(name, []).append(outcome)
    return {name: stats(rows.count('correct'), len(rows)) for name, rows in outcomes.items()}


def forecast_result(**match):
    consensus = {'prediction': 'HOME', 'agreement_pct': 100, 'avg_probabilities': {'HOME': 60, 'DRAW': 25, 'AWAY': 15}}
    model = {'prediction': 'HOME', 'confidence': 60, 'probabilities': {'HOME': 60, 'DRAW': 25, 'AWAY': 15}}
    abstained = {**model, 'prediction': 'DRAW', 'abstained': True, 'abstain_reason': 'benchmark_only'}
    bundle = {
        'predictions': {'XGBoost': model, 'LSTM': abstained, 'consensus': consensus},
        'market_predictions': {
            'btts': {
                'KNN': {'prediction': 'NO', 'probabilities': {'YES': 45, 'NO': 55}},
                'LSTM': {**abstained, 'prediction': 'YES'},
                'consensus': {'prediction': 'NO', 'agreement_pct': 100, 'avg_probabilities': {'YES': 45, 'NO': 55}},
            },
            'total_goals': {'LightGBM': {'prediction': 2.66}, 'consensus': {'prediction': 2.66}},
        },
    }
    return {
        'match': {
            'event_id': 17, 'country': 'england', 'league': 'premier_league', 'comp_type': 'league',
            'home': 'Home', 'away': 'Away', 'date': FLOW_DATE, 'start_time': '16:00', 'start_timestamp': KICKOFF,
            'status': 'upcoming', **match,
        },
        'forecast_generated_timestamp': predict_today.time.time() - 1,
        'confirmed_lineups_available': False,
        'default_prediction_variant': 'without_odds',
        'prediction_variants': {'without_odds': bundle},
        **bundle,
    }


class SharedCasesTests(unittest.TestCase):
    def test_every_case_has_the_agreed_outcome_and_skip_reason(self):
        for case, match in zip(SHARED['cases'], shared_matches()):
            with self.subTest(case['name']):
                outcomes, reason = settle_prematch_result(match)
                self.assertEqual((outcomes.pop('consensus', None), reason), (case['outcome'], case['skip_reason']))
                self.assertEqual(outcomes, case.get('models', {}))

    def test_summary_drops_stale_totals_and_counts_only_saved_picks_of_each_model(self):
        report = {
            'date': DATE,
            'matches': shared_matches(),
            'summary': {'model_accuracy': copy.deepcopy(SHARED['stale_model_accuracy'])},
        }

        predict_today._refresh_report_summary_counts(report)

        accuracy = report['summary']['model_accuracy']
        self.assertEqual(accuracy, expected_accuracy())
        self.assertEqual(list(accuracy), ['KNN', 'XGBoost', 'consensus'])
        self.assertEqual(report['summary']['accuracy_skipped'], dict(Counter(
            case['skip_reason'] for case in SHARED['cases'] if case['skip_reason']
        )))

    def test_no_eligible_forecast_gives_no_accuracy_instead_of_zero(self):
        late = [match for case, match in zip(SHARED['cases'], shared_matches()) if case['skip_reason'] == 'late_record']

        self.assertEqual(predict_today.calculate_model_accuracy(late), {})


class ReportFlowTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        for name, value in (
            ('REPORTS_DIR', self.directory),
            ('_build_canonical_raw_event_index', lambda _base: {}),
            ('_report_match_included_in_daily', lambda _match: True),
            ('refresh_loaded_report_odds_variants', lambda *_args, **_kwargs: 0),
        ):
            self.enterContext(patch.object(predict_today, name, value))
        self.clock = self.enterContext(patch('time.time', return_value=KICKOFF - 3600))
        self.enterContext(redirect_stdout(StringIO()))

    def save(self, result):
        report = predict_today.create_report_from_results([result], FLOW_DATE)
        predict_today.save_report(report, FLOW_DATE, fresh_results=[result])

    def update(self, source_match, source_ok=True):
        with (
            patch.object(sys, 'argv', ['predict_today.py', FLOW_DATE, '--update', '--ignore-cooldown']),
            patch.object(predict_today, 'update_match_results', return_value={'source_ok': source_ok}),
            patch.object(predict_today, 'find_matches_for_date', return_value=[source_match]),
        ):
            predict_today.main()
        return predict_today.load_existing_report(FLOW_DATE)

    def history(self):
        root = self.directory / '.forecast-history'
        return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob('*.json')}

    def test_scrape_after_the_match_counts_nothing(self):
        self.clock.return_value = KICKOFF + 8 * 3600
        self.save(forecast_result(status='finished', result='H', score='2-0'))

        report = predict_today.load_existing_report(FLOW_DATE)
        self.assertEqual(report['summary']['finished_matches'], 1)
        self.assertEqual(report['matches'][0]['actual_score'], '2-0')
        self.assertEqual(report['summary']['model_accuracy'], {})
        self.assertEqual(report['summary']['accuracy_skipped'], {'no_record': 1})
        self.assertEqual(self.history(), {})

    def test_the_record_keeps_every_model_pick_that_was_not_abstained(self):
        self.save(forecast_result())

        record = predict_today.load_existing_report(FLOW_DATE)['matches'][0]['prematch_forecasts']['before_lineups']
        self.assertEqual({target: market['models'] for target, market in record['markets'].items()}, {
            'result': {'XGBoost': 'HOME'},
            'btts': {'KNN': 'NO'},
            'total_goals': {'LightGBM': 2.66},
        })

    def test_a_record_saved_without_models_is_not_completed_later(self):
        without_models = forecast_result()
        for name in ('XGBoost', 'LSTM'):
            without_models['prediction_variants']['without_odds']['predictions'].pop(name)
        self.save(without_models)
        saved = self.history()
        self.clock.return_value += 60
        self.save(forecast_result())

        self.assertEqual(self.history(), saved)
        self.clock.return_value = KICKOFF + 8 * 3600
        report = self.update(forecast_result(status='finished', result='H', score='2-0')['match'])
        self.assertEqual(report['summary']['model_accuracy'], {'consensus': stats(1, 1)})

    def test_late_result_settles_the_saved_forecast_once_however_often_it_runs(self):
        self.save(forecast_result())
        saved = self.history()
        self.assertEqual(len(saved), 1)
        self.clock.return_value = KICKOFF + 5 * 86400
        finished = forecast_result(status='finished', result='A', score='0-1')['match']

        for _ in range(3):
            report = self.update(finished)
            self.assertEqual(report['summary']['model_accuracy'], {'XGBoost': stats(0, 1), 'consensus': stats(0, 1)})
            self.assertEqual(report['summary']['accuracy_skipped'], {})
        self.assertEqual(self.history(), saved)

    def test_rebuilt_entry_takes_the_saved_record_not_the_forecast_made_after_the_match(self):
        self.save(forecast_result())
        (self.directory / FLOW_DATE / 'predictions_unfinished.json').unlink()
        self.clock.return_value = KICKOFF + 8 * 3600
        rebuilt = forecast_result(status='finished', result='D', score='1-1')
        for name in ('XGBoost', 'consensus'):
            rebuilt['predictions'][name]['prediction'] = 'DRAW'
        self.save(rebuilt)

        report = predict_today.load_existing_report(FLOW_DATE)
        self.assertEqual(report['matches'][0]['consensus']['prediction'], 'DRAW')
        self.assertEqual(report['matches'][0]['predictions']['XGBoost']['prediction'], 'DRAW')
        self.assertEqual(report['summary']['model_accuracy'], {'XGBoost': stats(0, 1), 'consensus': stats(0, 1)})

    def test_a_postponed_match_is_settled_once_on_the_new_date(self):
        self.save(forecast_result())
        self.clock.return_value = KICKOFF + 86400
        moved = forecast_result(
            start_timestamp=KICKOFF + 2 * 86400, date=NEW_DATE, status='finished', result='H', score='1-0')
        report = predict_today.create_report_from_results([moved], NEW_DATE)
        predict_today.save_report(report, NEW_DATE, fresh_results=[moved])
        postponed = self.update(forecast_result(status='postponed')['match'])

        self.assertEqual(postponed['summary']['model_accuracy'], {})
        new = predict_today.load_existing_report(NEW_DATE)
        self.assertEqual(new['summary']['model_accuracy'], {'XGBoost': stats(1, 1), 'consensus': stats(1, 1)})
        recorded = new['matches'][0]['prematch_forecasts']['before_lineups']['recorded_at']
        self.assertEqual(datetime.fromisoformat(recorded.replace('Z', '+00:00')),
                         datetime.fromtimestamp(KICKOFF - 3600, timezone.utc))

    def test_dropping_stale_totals_is_not_a_result_confirmed_during_a_block(self):
        self.save(forecast_result(status='finished', result='H', score='2-0'))
        path = self.directory / FLOW_DATE / 'predictions_finished.json'
        report = json.loads(path.read_text(encoding='utf-8'))
        report['summary']['model_accuracy'] = SHARED['stale_model_accuracy']
        path.write_text(json.dumps(report), encoding='utf-8')
        before = path.read_bytes()

        with self.assertRaises(SystemExit) as stopped:
            self.update(forecast_result(status='finished', result='H', score='2-0')['match'], source_ok=False)

        self.assertEqual(stopped.exception.code, 1)
        self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
