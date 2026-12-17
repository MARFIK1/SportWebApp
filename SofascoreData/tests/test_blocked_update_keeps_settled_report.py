import copy
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import predict_today
from sofascore.card_settlement import CARD_PROFILE_FIELD, LEGACY_CARD_PROFILE, PL_CARD_PROFILE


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
    'match_events',
    'match_lineups',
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
        'match_events': [{'type': 'goal', 'minute': 10 + index, 'team': 'home'}],
        'match_events_collected': True,
        'match_lineups': {'confirmed': True, 'home': {'players': [f'H{index}']}, 'away': {'players': [f'A{index}']}},
        'match_lineups_collected': True,
        'match_lineups_checked': True,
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


def settled_cards(match, profile):
    by_profile = match.get('actual_cards_by_profile')
    if isinstance(by_profile, dict) and profile in by_profile:
        return by_profile[profile]
    return match.get('actual_cards') if (match.get('actual_cards_profile') or LEGACY_CARD_PROFILE) == profile else None


def cards_over_3_5(match, profile):
    cards = settled_cards(match, profile)
    return None if cards is None else ('OVER' if cards > 3.5 else 'UNDER')


def settled_report():
    return {
        'date': REPORT_DATE,
        'status': 'finished',
        'updated_at': '2026-12-08 23:25:57',
        'summary': {},
        'matches': [settled_report_match(index) for index in range(len(RESULTS))],
    }


class BlockedUpdateKeepsSettledReportTests(unittest.TestCase):
    def run_blocked_update(self, source_variant):
        sources = [source_match(index, source_variant) for index in range(len(RESULTS))]
        return self.run_update(sources, source_ok=False)

    def run_update(self, sources, *, source_ok, matched_count=None, prepare=None):
        report = settled_report()
        if prepare:
            prepare(report)

        with tempfile.TemporaryDirectory() as tmp:
            reports_dir = Path(tmp) / 'reports'
            data_dir = Path(tmp) / 'data'
            date_dir = reports_dir / REPORT_DATE
            date_dir.mkdir(parents=True)
            data_dir.mkdir()

            with (
                patch.object(predict_today, 'REPORTS_DIR', reports_dir),
                patch.object(predict_today, 'DATA_DIR', data_dir),
                patch.object(predict_today, 'SELECTED_EVENT_ID', None),
            ):
                predict_today.save_report(report, REPORT_DATE)
                before = kept(predict_today.load_existing_report(REPORT_DATE))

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
            with patch.object(predict_today, 'REPORTS_DIR', reports_dir):
                saved = predict_today.load_existing_report(REPORT_DATE)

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
            'actual_cards_by_profile': {LEGACY_CARD_PROFILE: 5, PL_CARD_PROFILE: 3},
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

    def test_card_corrections_keep_the_total_and_the_profile_map_consistent_for_the_consumer(self):
        cases = (
            ('4 -> 5', {'total_cards': 5}, 5, 3, 'OVER'),
            ('4 -> 3', {'total_cards': 3}, 3, 3, 'UNDER'),
            ('4 -> 0', {'total_cards': 0}, 0, 3, 'UNDER'),
            ('missing value', {'total_cards': None}, 4, 3, 'OVER'),
            (
                'partial map',
                {CARD_PROFILE_FIELD: PL_CARD_PROFILE, 'total_cards': 5, 'card_totals_by_profile': {PL_CARD_PROFILE: 5, LEGACY_CARD_PROFILE: None}},
                4,
                5,
                'OVER',
            ),
            (
                'total disagrees with the map of the same profile',
                {CARD_PROFILE_FIELD: PL_CARD_PROFILE, 'total_cards': 5, 'card_totals_by_profile': {PL_CARD_PROFILE: 6}},
                4,
                3,
                'OVER',
            ),
        )
        for label, card_fields, legacy, pl, legacy_over in cases:
            with self.subTest(label):
                sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
                sources[0].update(card_fields)

                before, _files, saved = self.run_update(sources, source_ok=True)
                match = saved['matches'][0]

                self.assertEqual(settled_cards(match, LEGACY_CARD_PROFILE), legacy)
                self.assertEqual(settled_cards(match, PL_CARD_PROFILE), pl)
                self.assertEqual(cards_over_3_5(match, LEGACY_CARD_PROFILE), legacy_over)
                self.assertEqual(match['actual_cards_by_profile'][match['actual_cards_profile']], match['actual_cards'])
                self.assertEqual(kept(saved)[1:], before[1:])

    def test_inconsistent_result_and_score_pair_is_rejected_even_with_the_same_label(self):
        for source_ok, matched_count in ((False, None), (True, 0)):
            with self.subTest(source_ok=source_ok):
                sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
                sources[0].update({'result': 'H', 'score': '0-3'})

                before, files, saved = self.run_update(sources, source_ok=source_ok, matched_count=matched_count)

                self.assertEqual(files, ['predictions_finished.json'])
                self.assertEqual(kept(saved), before)

    def test_rejected_shootout_sum_does_not_replace_saved_events_or_lineups(self):
        sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
        sources[1] = {
            **raw_source_match(1, '5-4'),
            'match_events': [{'type': 'goal', 'minute': 90, 'team': 'away'}],
            'match_events_collected': True,
            'match_lineups': {'confirmed': True, 'home': {'players': ['X1']}, 'away': {'players': ['X2']}},
            'match_lineups_collected': True,
        }

        before, files, saved = self.run_update(sources, source_ok=False)

        self.assertEqual(files, ['predictions_finished.json'])
        self.assertEqual(kept(saved), before)

    def test_consistent_source_still_fills_in_missing_lineups(self):
        lineups = {'confirmed': True, 'home': {'players': ['N1']}, 'away': {'players': ['N2']}}
        sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
        sources[0].update({'match_lineups': lineups, 'match_lineups_collected': True})

        def without_lineups(report):
            for key in ('match_lineups', 'match_lineups_collected', 'match_lineups_checked'):
                report['matches'][0].pop(key)

        before, _files, saved = self.run_update(sources, source_ok=False, prepare=without_lineups)

        self.assertIsNone(before[0]['match_lineups'])
        self.assertEqual(saved['matches'][0]['match_lineups'], lineups)
        self.assertEqual({**kept(saved)[0], 'match_lineups': None}, before[0])

    def test_fresh_results_path_keeps_a_settled_match_against_live_and_not_started_snapshots(self):
        for variant in ('live snapshot', 'not started snapshot'):
            with self.subTest(variant):
                report = settled_report()
                before = kept(report)

                predict_today.update_report_with_results(
                    report,
                    [{'match': source_match(index, variant)} for index in range(len(RESULTS))],
                    now_timestamp=1796700000,
                )

                self.assertEqual(kept(report), before)

    def test_fresh_results_path_still_applies_a_consistent_correction(self):
        report = settled_report()
        sources = [source_match(index, 'same results') for index in range(len(RESULTS))]
        sources[0].update({'result': 'D', 'score': '2-2'})

        predict_today.update_report_with_results(report, [{'match': source} for source in sources], now_timestamp=1796700000)

        self.assertEqual(report['matches'][0]['status'], 'finished')
        self.assertEqual((report['matches'][0]['actual_result'], report['matches'][0]['actual_score']), ('DRAW', '2-2'))
        self.assertFalse(report['matches'][0]['consensus']['correct'])


if __name__ == '__main__':
    unittest.main()
