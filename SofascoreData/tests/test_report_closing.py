import copy
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import predict_today


REPORT_DATE = '2026-12-11'


def report_match(index, *, finished=False):
    match = {
        'id': f'match-{index}',
        'event_id': 9000 + index,
        'league': 'england/premier_league',
        'comp_type': 'league',
        'home_team': f'Home {index}',
        'away_team': f'Away {index}',
        'start_time': '20:00',
        'start_timestamp': 1797019200 + index,
        'status': 'upcoming',
        'predictions': {
            'XGBoost': {'prediction': 'HOME', 'probabilities': {'HOME': 55.0, 'DRAW': 25.0, 'AWAY': 20.0}},
        },
        'consensus': {'prediction': 'HOME', 'avg_probabilities': {'HOME': 55.0, 'DRAW': 25.0, 'AWAY': 20.0}},
        'prematch_forecasts': {
            'before_lineups': {
                'recorded_at': '2026-12-11 12:00:00',
                'markets': {'result': {'prediction': 'HOME', 'probabilities_pct': {'HOME': 55.0, 'DRAW': 25.0, 'AWAY': 20.0}}},
            },
        },
    }
    if finished:
        match.update({
            'status': 'finished',
            'actual_score': '2-1',
            'actual_result': 'HOME',
            'prediction_correct': True,
        })
    return match


def report_with(matches):
    return {
        'date': REPORT_DATE,
        'status': 'unfinished',
        'updated_at': '2026-12-11 01:08:56',
        'summary': {},
        'matches': matches,
    }


def run_blocked_update(report):
    saved = []

    def save_report(saved_report, _target_date, **_kwargs):
        saved.append(copy.deepcopy(saved_report))
        return f"predictions_{saved_report['status']}.json"

    with (
        patch('sys.argv', ['predict_today.py', REPORT_DATE, '--update']),
        patch.object(predict_today, 'update_match_results', return_value={'source_ok': False}),
        patch.object(predict_today, 'load_existing_report', return_value=report),
        patch.object(predict_today, 'find_matches_for_date', return_value=[]),
        patch.object(predict_today, '_build_canonical_raw_event_index', return_value={}),
        patch.object(predict_today, 'refresh_loaded_report_odds_variants'),
        patch.object(predict_today, 'save_report', side_effect=save_report),
        redirect_stdout(StringIO()),
    ):
        predict_today.main()

    return saved


def preserved_fields(matches):
    keys = ('predictions', 'consensus', 'prematch_forecasts', 'actual_score', 'actual_result', 'prediction_correct')
    return [{key: match.get(key) for key in keys} for match in matches]


CASES = {
    '24 matches without a result': [report_match(index) for index in range(24)],
    '23 finished and one without a result': [report_match(index, finished=True) for index in range(23)] + [report_match(23)],
    '24 finished': [report_match(index, finished=True) for index in range(24)],
}

EXPECTED_STATUS = {
    '24 matches without a result': 'unfinished',
    '23 finished and one without a result': 'unfinished',
    '24 finished': 'finished',
}


class BlockedUpdateReportClosingTests(unittest.TestCase):
    def test_blocked_update_closes_the_report_only_when_every_match_is_settled(self):
        for name, matches in CASES.items():
            with self.subTest(name):
                before = preserved_fields(matches)

                saved = run_blocked_update(report_with(copy.deepcopy(matches)))

                self.assertEqual(len(saved), 1)
                report = saved[0]
                self.assertEqual(report['status'], EXPECTED_STATUS[name])
                self.assertEqual(len(report['matches']), 24)
                self.assertEqual(preserved_fields(report['matches']), before)

    def test_blocked_update_marks_past_matches_without_a_result_as_unknown(self):
        saved = run_blocked_update(report_with(copy.deepcopy(CASES['24 matches without a result'])))

        report = saved[0]
        self.assertEqual({match['status'] for match in report['matches']}, {'unknown'})
        self.assertEqual(report['summary']['unknown_matches'], 24)
        self.assertEqual(report['summary']['finished_matches'], 0)


class SummaryReportClosingTests(unittest.TestCase):
    def test_summary_refresh_closes_the_report_only_when_every_match_is_settled(self):
        for name, matches in CASES.items():
            with self.subTest(name):
                report = report_with(copy.deepcopy(matches))
                for match in report['matches']:
                    if match['status'] == 'upcoming':
                        match['status'] = 'unknown'
                before = preserved_fields(report['matches'])

                predict_today._refresh_report_summary_counts(report)

                self.assertEqual(report['status'], EXPECTED_STATUS[name])
                self.assertEqual(preserved_fields(report['matches']), before)

    def test_postponed_and_canceled_matches_do_not_keep_the_report_open(self):
        matches = [report_match(index, finished=True) for index in range(22)]
        matches.append({**report_match(22), 'status': 'postponed'})
        matches.append({**report_match(23), 'status': 'canceled'})
        report = report_with(matches)

        predict_today._refresh_report_summary_counts(report)

        self.assertEqual(report['status'], 'finished')


class SavedReportReopeningTests(unittest.TestCase):
    def test_saving_an_open_report_replaces_the_old_finished_file_and_keeps_results_and_prematch_forecasts(self):
        finished = report_match(0, finished=True)
        unknown = {**report_match(1), 'status': 'unknown'}
        old_report = {**report_with([finished, unknown]), 'status': 'finished'}
        expected = preserved_fields(old_report['matches'])

        with tempfile.TemporaryDirectory() as tmp, patch.object(predict_today, 'REPORTS_DIR', Path(tmp)), \
                patch.object(predict_today, 'SELECTED_EVENT_ID', None), redirect_stdout(StringIO()):
            reports_dir = Path(tmp)
            date_dir = reports_dir / REPORT_DATE
            date_dir.mkdir()
            (date_dir / 'predictions_finished.json').write_text(json.dumps(old_report), encoding='utf-8')
            for match in old_report['matches']:
                history_dir = reports_dir / '.forecast-history' / str(match['event_id'])
                history_dir.mkdir(parents=True)
                (history_dir / 'before_lineups.json').write_text(
                    json.dumps(match['prematch_forecasts']['before_lineups']),
                    encoding='utf-8',
                )

            report = predict_today.load_existing_report(REPORT_DATE)
            predict_today._refresh_report_summary_counts(report)
            saved_path = predict_today.save_report(report, REPORT_DATE)

            self.assertEqual(saved_path, date_dir / 'predictions_unfinished.json')
            self.assertEqual(
                sorted(path.name for path in date_dir.glob('predictions_*.json')),
                ['predictions_unfinished.json'],
            )
            self.assertEqual(list(reports_dir.glob('predictions_*.json')), [])
            saved = json.loads(saved_path.read_text(encoding='utf-8'))

        self.assertEqual(saved['status'], 'unfinished')
        self.assertEqual([match['status'] for match in saved['matches']], ['finished', 'unknown'])
        self.assertEqual(preserved_fields(saved['matches']), expected)


if __name__ == '__main__':
    unittest.main()
