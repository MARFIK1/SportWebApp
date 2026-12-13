import copy
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import predict_today
from sofascore.card_settlement import LEGACY_CARD_PROFILE, PL_CARD_PROFILE


REPORT_DATE = '2026-12-07'
RESULTS = [
    ('H', '2-1', 'HOME', None),
    ('D', '1-1', 'DRAW', '4-3'),
    ('A', '0-2', 'AWAY', None),
]
CONFLICTING_CODES = ['D', 'A', 'H']
KEPT_FIELDS = (
    'status',
    'actual_result',
    'actual_score',
    'actual_penalty_score',
    'decided_by_penalties',
    'actual_cards',
    'actual_cards_profile',
    'actual_cards_by_profile',
    'actual_corners',
    'predictions',
    'consensus',
    'prematch_forecasts',
)


def settled_report_match(index):
    _code, score, label, penalty_score = RESULTS[index]
    forecast = {'prediction': 'HOME', 'probabilities_pct': {'HOME': 50.0, 'DRAW': 30.0, 'AWAY': 20.0}}
    return {
        'id': str(7000 + index),
        'event_id': 7000 + index,
        'league': 'italy/serie_a',
        'comp_type': 'league',
        'home_team': f'Home {index}',
        'away_team': f'Away {index}',
        'start_time': '18:00',
        'start_timestamp': 1796662800 + index,
        'status': 'finished',
        'actual_result': label,
        'actual_score': score,
        'actual_penalty_score': penalty_score,
        'decided_by_penalties': penalty_score is not None,
        'actual_cards': 4,
        'actual_cards_profile': LEGACY_CARD_PROFILE,
        'actual_cards_by_profile': {LEGACY_CARD_PROFILE: 4, PL_CARD_PROFILE: 3},
        'actual_corners': 9,
        'predictions': {
            'XGBoost': {'prediction': 'HOME', 'probabilities': {'HOME': 50.0, 'DRAW': 30.0, 'AWAY': 20.0}, 'correct': label == 'HOME'},
        },
        'consensus': {'prediction': 'HOME', 'avg_probabilities': {'HOME': 50.0, 'DRAW': 30.0, 'AWAY': 20.0}, 'correct': label == 'HOME'},
        'prematch_forecasts': {
            'before_lineups': {'recorded_at': '2026-12-07T16:00:00Z', 'markets': {'result': forecast}},
            'confirmed_lineups': {'recorded_at': '2026-12-07T17:05:00Z', 'markets': {'result': forecast}},
        },
    }


def raw_source_match(index, score=None):
    home_score, away_score = (int(goals) for goals in (score or RESULTS[index][1]).split('-'))
    raw = {
        'event_id': 7000 + index,
        'date': REPORT_DATE,
        'time': '18:00',
        'start_timestamp': 1796662800 + index,
        'status': 'finished',
        'home_team': f'Home {index}',
        'away_team': f'Away {index}',
        'home_score': home_score,
        'away_score': away_score,
    }
    return predict_today._raw_match_to_match_data(raw, 'league', 'italy', 'serie_a')


def source_match(index, variant):
    code, score, _label, penalty_score = RESULTS[index]
    base = {
        'event_id': 7000 + index,
        'date': REPORT_DATE,
        'home': f'Home {index}',
        'away': f'Away {index}',
        'country': 'italy',
        'league': 'serie_a',
        'comp_type': 'league',
        'start_timestamp': 1796662800 + index,
    }
    finished = {
        **base,
        'status': 'finished',
        'result': code,
        'score': score,
        'penalty_score': penalty_score,
        'decided_by_penalties': penalty_score is not None,
        'total_cards': 4,
        'total_corners': 9,
    }
    if variant == 'same results':
        return finished
    if variant == 'result without score':
        return {**finished, 'score': None}
    if variant == 'same result without cards and corners':
        return {key: value for key, value in finished.items() if key not in ('total_cards', 'total_corners')}
    if variant == 'conflicting result without score':
        return {**finished, 'result': CONFLICTING_CODES[index], 'score': None}
    if variant == 'same result without penalty data':
        return {key: value for key, value in finished.items() if key not in ('penalty_score', 'decided_by_penalties')}
    if variant == 'raw record without penalties and card statistics':
        return raw_source_match(index)
    if variant == 'raw score including the saved shootout':
        return raw_source_match(index, '5-4' if index == 1 else None)
    if variant == 'not started snapshot':
        return {**base, 'status': 'notstarted', 'result': None, 'score': None}
    if variant == 'live snapshot':
        return {**base, 'status': 'inprogress', 'result': None, 'score': '0-0'}
    raise ValueError(variant)


def kept(report):
    return [{key: match.get(key) for key in KEPT_FIELDS} for match in report['matches']]


class BlockedUpdateKeepsSettledReportTests(unittest.TestCase):
    def run_blocked_update(self, source_variant):
        sources = [source_match(index, source_variant) for index in range(len(RESULTS))]
        return self.run_update(sources, source_ok=False)

    def run_update(self, sources, *, source_ok, matched_count=None):
        report = {
            'date': REPORT_DATE,
            'status': 'finished',
            'updated_at': '2026-12-08 23:25:57',
            'summary': {},
            'matches': [settled_report_match(index) for index in range(len(RESULTS))],
        }
        before = kept(report)

        with tempfile.TemporaryDirectory() as tmp:
            reports_dir = Path(tmp) / 'reports'
            data_dir = Path(tmp) / 'data'
            date_dir = reports_dir / REPORT_DATE
            date_dir.mkdir(parents=True)
            data_dir.mkdir()
            (date_dir / 'predictions_finished.json').write_text(json.dumps(report), encoding='utf-8')

            with (
                patch.object(predict_today, 'REPORTS_DIR', reports_dir),
                patch.object(predict_today, 'DATA_DIR', data_dir),
                patch.object(predict_today, 'SELECTED_EVENT_ID', None),
                patch('sys.argv', ['predict_today.py', REPORT_DATE, '--update']),
                patch.object(
                    predict_today,
                    'update_match_results',
                    return_value={'source_ok': source_ok, 'matched_count': matched_count},
                ),
                patch.object(predict_today, 'find_matches_for_date', return_value=copy.deepcopy(sources)),
                patch.object(predict_today, 'load_models', side_effect=AssertionError('models must not load')),
                redirect_stdout(StringIO()),
            ):
                try:
                    predict_today.main()
                except SystemExit:
                    pass

            files = sorted(path.name for path in date_dir.glob('predictions_*.json'))
            saved = json.loads((date_dir / files[0]).read_text(encoding='utf-8'))

        return before, files, saved

    def test_blocked_update_without_newer_local_results_keeps_results_statuses_and_prematch_forecasts(self):
        variants = (
            'same results',
            'not started snapshot',
            'live snapshot',
            'result without score',
            'same result without cards and corners',
            'conflicting result without score',
            'same result without penalty data',
            'raw record without penalties and card statistics',
            'raw score including the saved shootout',
        )
        for variant in variants:
            with self.subTest(variant):
                before, files, saved = self.run_blocked_update(variant)

                self.assertEqual(files, ['predictions_finished.json'])
                self.assertEqual(saved['status'], 'finished')
                self.assertEqual(kept(saved), before)

    def test_confirmed_fresh_result_still_corrects_the_saved_one(self):
        sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
        sources[0].update({'result': 'D', 'score': '2-2', 'total_cards': 5, 'total_corners': 7})

        before, files, saved = self.run_update(sources, source_ok=True)

        corrected = {
            **before[0],
            'actual_result': 'DRAW',
            'actual_score': '2-2',
            'actual_cards': 5,
            'actual_corners': 7,
            'predictions': {'XGBoost': {**before[0]['predictions']['XGBoost'], 'correct': False}},
            'consensus': {**before[0]['consensus'], 'correct': False},
        }
        self.assertEqual(files, ['predictions_finished.json'])
        self.assertEqual(saved['status'], 'finished')
        self.assertEqual(kept(saved), [corrected, *before[1:]])

    def test_confirmed_decisive_score_clears_the_saved_shootout(self):
        sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
        sources[1] = raw_source_match(1, '2-1')

        before, files, saved = self.run_update(sources, source_ok=True)

        corrected = {
            **before[1],
            'actual_result': 'HOME',
            'actual_score': '2-1',
            'actual_penalty_score': None,
            'decided_by_penalties': False,
            'predictions': {'XGBoost': {**before[1]['predictions']['XGBoost'], 'correct': True}},
            'consensus': {**before[1]['consensus'], 'correct': True},
        }
        self.assertEqual(files, ['predictions_finished.json'])
        self.assertEqual(kept(saved), [before[0], corrected, before[2]])


    def test_source_ok_without_matched_events_keeps_shootout_against_raw_score_including_it(self):
        sources = [source_match(index, 'raw score including the saved shootout') for index in range(len(RESULTS))]

        before, files, saved = self.run_update(sources, source_ok=True, matched_count=0)

        self.assertEqual(files, ['predictions_finished.json'])
        self.assertEqual(saved['status'], 'finished')
        self.assertEqual(kept(saved), before)


if __name__ == '__main__':
    unittest.main()
