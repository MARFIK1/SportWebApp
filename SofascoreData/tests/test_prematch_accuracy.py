import copy
import json
import sys
import unittest
from collections import Counter
from contextlib import contextmanager, redirect_stdout
from datetime import datetime, timezone
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import predict_today
from sofascore.forecast_history import settle_prematch_result
from sofascore.utils import extract_match_data, merge_and_sort_matches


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


def local_time(timestamp):
    return datetime.fromtimestamp(timestamp).strftime('%H:%M')


def confirmed(start_timestamp, at=KICKOFF + 4 * 3600):
    return {'start_timestamp': start_timestamp, 'confirmed_at': at}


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

    def update(self, source_match, source_ok=True, matched_count=1):
        with (
            patch.object(sys, 'argv', ['predict_today.py', FLOW_DATE, '--update', '--ignore-cooldown']),
            patch.object(predict_today, 'update_match_results', return_value={
                'source_ok': source_ok, 'matched_count': matched_count if source_ok else 0,
            }),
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

    def test_a_moved_start_alone_is_not_a_result_confirmed_during_a_block(self):
        finished = forecast_result(status='finished', result='H', score='2-0')
        self.save(finished)
        path = self.directory / FLOW_DATE / 'predictions_finished.json'
        before = path.read_bytes()

        with self.assertRaises(SystemExit) as stopped:
            self.update({**finished['match'], 'start_timestamp': KICKOFF - 7200}, source_ok=False)

        self.assertEqual(stopped.exception.code, 1)
        self.assertEqual(path.read_bytes(), before)

    def test_a_match_brought_forward_does_not_count_a_forecast_saved_after_the_real_start(self):
        for start, accuracy, skipped in (
            (KICKOFF - 2 * 3600, {}, {'late_record': 1}),
            (KICKOFF + 2 * 3600, {'XGBoost': stats(1, 1), 'consensus': stats(1, 1)}, {}),
        ):
            finished = forecast_result(
                status='finished', result='H', score='2-0', start_timestamp=start, start_time='14:00',
                start_confirmation=confirmed(start))
            for name, settle in (('update', self.update), ('new results', self.add_results)):
                with self.subTest(name, start=start):
                    self.clock.return_value = KICKOFF - 3600
                    self.save(forecast_result())
                    self.clock.return_value = KICKOFF + 8 * 3600
                    report = settle(finished['match'])
                    self.assertEqual(report['matches'][0]['start_timestamp'], start)
                    self.assertEqual(report['matches'][0]['start_time'], '14:00')
                    self.assertEqual(report['summary']['model_accuracy'], accuracy)
                    self.assertEqual(report['summary']['accuracy_skipped'], skipped)
                    for path in self.directory.rglob('predictions_*.json'):
                        path.unlink()

    def test_unconfirmed_older_data_fills_gaps_but_does_not_move_the_start_back(self):
        early = {'start_timestamp': KICKOFF - 7200, 'start_time': '14:00'}
        gaps = {
            'corners': ({'total_corners': 8}, 'actual_corners', 8),
            'cards': ({'total_cards': 4}, 'actual_cards', 4),
            'score': ({'score': '3-0'}, 'actual_score', '3-0'),
        }
        runs = {
            'blocked': lambda match: self.update(match, source_ok=False),
            'nothing matched': lambda match: self.update(match, matched_count=0),
            'another match confirmed': lambda match: self.update(match, matched_count=1),
            'new results': self.add_results,
        }
        for proof in ({}, {'start_confirmation': confirmed(KICKOFF - 7200)}):
            for run, refresh in runs.items():
                for gap, (fields, key, value) in gaps.items():
                    with self.subTest(gap, run=run, confirmed=bool(proof)):
                        for path in self.directory.rglob('predictions_*.json'):
                            path.unlink()
                        self.clock.return_value = KICKOFF - 3600
                        self.save(forecast_result())
                        self.clock.return_value = KICKOFF + 8 * 3600
                        finished = {'status': 'finished', 'result': 'H', 'score': '2-0'}
                        reports = [self.update(forecast_result(**finished, **early, **proof)['match'])]
                        stale = forecast_result(**{**finished, **fields})['match']
                        self.assertEqual((stale['start_timestamp'], stale['start_time']), (KICKOFF, '16:00'))
                        reports.append(refresh(stale))
                        self.assertEqual(reports[-1]['matches'][0][key], value)
                        reports.append(self.update(stale, matched_count=0))
                        for report in reports:
                            self.assertEqual({k: report['matches'][0][k] for k in early}, early)
                            self.assertEqual(report['summary']['model_accuracy'], {})
                            self.assertEqual(report['summary']['accuracy_skipped'], {'late_record': 1})

    def test_only_a_newer_confirmation_moves_a_confirmed_start(self):
        def finished(start, start_time, proof):
            return forecast_result(
                status='finished', result='H', score='2-0', start_timestamp=start, start_time=start_time, **proof)['match']

        self.save(forecast_result())
        self.clock.return_value = KICKOFF + 8 * 3600
        moved = finished(KICKOFF + 7200, '18:00', {'start_confirmation': confirmed(KICKOFF + 7200, at=KICKOFF)})
        for source, start in (
            (moved, KICKOFF + 7200),
            (finished(KICKOFF - 7200, '14:00', {}), KICKOFF + 7200),
            (finished(KICKOFF - 7200, '14:00', {'start_confirmation': confirmed(KICKOFF - 7200, at=KICKOFF - 60)}), KICKOFF + 7200),
            (finished(KICKOFF - 7200, '14:00', {'start_confirmation': confirmed(KICKOFF - 7200, at=KICKOFF + 60)}), KICKOFF - 7200),
            (finished(KICKOFF, '16:00', {'start_confirmation': confirmed(KICKOFF, at=KICKOFF + 120)}), KICKOFF),
        ):
            report = self.update(source)
            self.assertEqual(report['matches'][0]['start_timestamp'], start)
            self.assertEqual(report['summary']['accuracy_skipped'], {'late_record': 1} if start < KICKOFF else {})

    def add_results(self, source_match):
        result = {**forecast_result(), 'match': source_match}
        report = predict_today.update_report_with_results(predict_today.load_existing_report(FLOW_DATE), [result])
        predict_today.save_report(report, FLOW_DATE)
        return predict_today.load_existing_report(FLOW_DATE)

    def test_a_corrected_score_does_not_keep_the_old_extra_time_split(self):
        self.save(forecast_result())
        self.clock.return_value = KICKOFF + 8 * 3600
        finished = forecast_result(
            status='finished', result='H', score='2-1', home_score_et=1, away_score_et=0, normal_time_score='1-1')['match']
        self.assertEqual(self.update(finished)['summary']['model_accuracy']['consensus'], stats(0, 1))

        same_score = forecast_result(status='finished', result='H', score='2-1')['match']
        self.assertEqual(self.update(same_score)['summary']['model_accuracy']['consensus'], stats(0, 1))
        corrected = forecast_result(status='finished', result='H', score='3-1')['match']
        self.assertEqual(self.update(corrected)['summary']['model_accuracy']['consensus'], stats(1, 1))


class RawEventFlowTests(unittest.TestCase):
    SPLIT_FIELDS = ('home_score_et', 'away_score_et', 'actual_normal_time_score')

    def event(self, status, score=None):
        return {
            'id': 17, 'startTimestamp': int(KICKOFF), 'status': {'type': status},
            'season': {'name': 'Scheduled ' + FLOW_DATE},
            'homeTeam': {'id': 1, 'name': 'Home'}, 'awayTeam': {'id': 2, 'name': 'Away'},
            **copy.deepcopy(score or {'homeScore': {}, 'awayScore': {}}),
        }

    def write_raw(self, event):
        path = self.data / 'league' / 'england' / 'premier_league' / 'raw' / 'upcoming' / f'upcoming_scheduled_{FLOW_DATE}.json'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({
            'metadata': {'season': 'Scheduled ' + FLOW_DATE}, 'matches': [extract_match_data(event)], 'features': [],
        }), encoding='utf-8')

    def forecast(self, pick):
        [match] = predict_today.find_matches_for_date(FLOW_DATE)
        result = {**forecast_result(), 'match': match}
        result['prediction_variants']['without_odds']['predictions']['consensus']['prediction'] = pick
        report = predict_today.create_report_from_results([result], FLOW_DATE)
        predict_today.save_report(report, FLOW_DATE, fresh_results=[result])

    def update(self, event):
        scraper = SimpleNamespace(
            get_match_lineups=lambda _id: None, get_match_incidents=lambda _id: None,
            get_match_statistics=lambda _id: None, get_event_details=lambda _id: event,
        )
        events = ({('league', 'england', 'premier_league'): [event]}, 1)
        with (
            patch.object(sys, 'argv', ['predict_today.py', FLOW_DATE, '--update', '--ignore-cooldown']),
            patch.object(predict_today, '_fetch_tournament_scheduled_events_by_comp', return_value=events),
            patch.object(predict_today, 'update_match_results', lambda date: predict_today._update_results_from_scheduled_events(
                scraper, date, self.data, {'league': {}})),
        ):
            predict_today.main()

    def finish_by_update(self, event):
        self.update(event)

    def finish_by_new_report(self, event):
        self.write_raw(event)
        [match] = predict_today.find_matches_for_date(FLOW_DATE)
        report = predict_today.create_report_from_results([{**forecast_result(), 'match': match}], FLOW_DATE)
        predict_today.save_report(report, FLOW_DATE)

    @contextmanager
    def saved_before_kickoff(self, pick):
        with TemporaryDirectory() as directory:
            self.data = Path(directory) / 'data'
            with (
                patch.object(predict_today, 'DATA_DIR', self.data),
                patch.object(predict_today, 'REPORTS_DIR', Path(directory) / 'reports'),
                patch.object(predict_today, '_report_match_included_in_daily', lambda _match: True),
                patch.object(predict_today, 'refresh_loaded_report_odds_variants', lambda *_args, **_kwargs: 0),
                patch('time.time', return_value=KICKOFF - 3600) as clock,
                patch('time.sleep'),
                redirect_stdout(StringIO()),
            ):
                self.write_raw(self.event('notstarted'))
                self.forecast(pick)
                clock.return_value = KICKOFF + 8 * 3600
                yield

    def test_raw_score_reaches_the_report_and_is_settled_after_90_minutes(self):
        for case in (case for case in SHARED['cases'] if 'raw' in case):
            pick = case['match']['prematch_forecasts']['before_lineups']['markets']['result']['prediction']
            expected = {
                **dict.fromkeys(self.SPLIT_FIELDS),
                **{key: value for key, value in case['match'].items() if key != 'prematch_forecasts'},
            }
            for finish in (self.finish_by_update, self.finish_by_new_report):
                with self.subTest(case['name'], path=finish.__name__), self.saved_before_kickoff(pick):
                    finish(self.event('finished', case['raw']))
                    report = predict_today.load_existing_report(FLOW_DATE)

                    [match] = report['matches']
                    self.assertEqual({key: match.get(key) for key in expected}, expected)
                    outcomes, reason = settle_prematch_result(match)
                    self.assertEqual((outcomes.get('consensus'), reason), (case['outcome'], case['skip_reason']))
                    self.assertEqual(report['summary']['accuracy_skipped'], {reason: 1} if reason else {})

    def test_an_earlier_start_in_the_raw_event_makes_the_saved_forecast_late(self):
        score = {'homeScore': {'display': 2}, 'awayScore': {'display': 0}}
        for finish in (self.finish_by_update, self.finish_by_new_report):
            for moved_by, skipped in ((-2 * 3600, {'late_record': 1}), (-1800, {}), (2 * 3600, {})):
                with self.subTest(path=finish.__name__, moved_by=moved_by), self.saved_before_kickoff('HOME'):
                    finish({**self.event('finished', score), 'startTimestamp': int(KICKOFF) + moved_by})
                    report = predict_today.load_existing_report(FLOW_DATE)

                    self.assertEqual(report['matches'][0]['start_timestamp'], KICKOFF + moved_by)
                    self.assertEqual(report['summary']['accuracy_skipped'], skipped)
                    self.assertEqual('consensus' in report['summary']['model_accuracy'], not skipped)

    def raw_matches(self):
        return {path: json.loads(path.read_text(encoding='utf-8')) for path in self.data.rglob('*.json')}

    def test_a_stale_raw_copy_does_not_undo_the_start_confirmed_by_the_event(self):
        score = {'homeScore': {'display': 2}, 'awayScore': {'display': 0}}
        other = {
            **self.event('finished', score), 'id': 18,
            'homeTeam': {'id': 3, 'name': 'Third'}, 'awayTeam': {'id': 4, 'name': 'Fourth'},
        }
        stale = {
            'event_id': 17, 'date': FLOW_DATE, 'time': '16:00', 'start_timestamp': KICKOFF, 'status': 'finished',
            'home_team_id': 1, 'home_team': 'Home', 'away_team_id': 2, 'away_team': 'Away', 'home_score': 2, 'away_score': 0,
            'home_cornerkicks': 5, 'away_cornerkicks': 3,
        }
        for keep_confirmed_copy in (True, False):
            with self.subTest(keep_confirmed_copy=keep_confirmed_copy), self.saved_before_kickoff('HOME'):
                self.update({**self.event('finished', score), 'startTimestamp': int(KICKOFF) - 7200})
                [path] = (path for path in self.raw_matches() if path.parent.name == 'upcoming')
                current = json.loads(path.read_text(encoding='utf-8'))
                if not keep_confirmed_copy:
                    current['matches'] = []
                current['matches'].append(extract_match_data({**other, 'status': {'type': 'notstarted'}}))
                path.write_text(json.dumps(current), encoding='utf-8')
                archive = path.parent.parent / 'premier_league_26_27.json'
                archive.write_text(json.dumps({'metadata': {}, 'matches': [stale]}), encoding='utf-8')

                with patch.object(predict_today, '_fetch_direct_event_fallbacks', return_value=[]):
                    self.update(other)
                report = predict_today.load_existing_report(FLOW_DATE)

                match = next(row for row in report['matches'] if row['event_id'] == 17)
                self.assertEqual(match['actual_corners'], 8)
                self.assertEqual((match['start_timestamp'], match['start_time']), (KICKOFF - 7200, local_time(KICKOFF - 7200)))
                self.assertEqual(report['summary']['accuracy_skipped'], {'late_record': 1})

    def test_every_answer_about_the_match_renews_the_confirmation(self):
        match = {'event_id': 17, 'date': FLOW_DATE, 'time': '16:00', 'start_timestamp': KICKOFF}
        with patch('time.time', side_effect=[100, 200]):
            for at in (100, 200):
                self.assertTrue(predict_today._sync_match_schedule(match, {'id': 17, 'startTimestamp': KICKOFF}))
                self.assertEqual(match['start_confirmation'], confirmed(KICKOFF, at))
        self.assertFalse(predict_today._sync_match_schedule(match, {'id': 17}))
        self.assertEqual(match['start_confirmation'], confirmed(KICKOFF, 200))

    def test_merging_raw_copies_keeps_the_newest_confirmation(self):
        def row(start, at, status):
            return {'event_id': 17, 'date': FLOW_DATE, 'status': status, 'start_timestamp': start,
                    **({'start_confirmation': confirmed(start, at)} if at else {})}

        newest = row(KICKOFF - 7200, 200, 'upcoming')
        for copy_ in (row(KICKOFF, None, 'finished'), row(KICKOFF, 100, 'finished'), row(KICKOFF, 100, 'upcoming')):
            for pair in ((newest, copy_), (copy_, newest)):
                with self.subTest(pair=pair):
                    [merged] = merge_and_sort_matches([pair[0]], [pair[1]])
                    converted = [predict_today._raw_match_to_match_data(item, 'league', 'england', 'premier_league') for item in pair]
                    for source in (
                        predict_today._raw_match_to_match_data(merged, 'league', 'england', 'premier_league'),
                        predict_today._merge_source_match(*converted),
                    ):
                        self.assertEqual(source['start_timestamp'], KICKOFF - 7200)
                        self.assertEqual(source['start_confirmation'], confirmed(KICKOFF - 7200, 200))

    def test_a_richer_copy_of_the_same_match_keeps_its_extra_time(self):
        raw = extract_match_data(self.event('finished', {
            'homeScore': {'display': 2, 'normaltime': 1, 'overtime': 1}, 'awayScore': {'display': 1, 'normaltime': 1, 'overtime': 0},
        }))
        rich = predict_today._raw_match_to_match_data(raw, 'league', 'england', 'premier_league', source_rank=1)
        bare = {'event_id': 17, 'date': raw['date'], 'status': 'finished', 'home_score': 2, 'away_score': 1}
        poor = predict_today._raw_match_to_match_data(bare, 'league', 'england', 'premier_league', source_rank=2)
        other = predict_today._raw_match_to_match_data({**bare, 'home_score': 3}, 'league', 'england', 'premier_league', source_rank=2)

        def split(match):
            fields = predict_today._actual_fields_from_match(match)
            return [fields.get(key) for key in self.SPLIT_FIELDS]

        self.assertEqual(split(predict_today._merge_source_match(rich, poor)), [1, 0, '1-1'])
        self.assertEqual(split(predict_today._merge_source_match(rich, other)), [None, None, None])


if __name__ == '__main__':
    unittest.main()
