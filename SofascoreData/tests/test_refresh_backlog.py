import json
import os
import re
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import predict_today
import refresh_backlog
import sofascore


NOW = datetime(2026, 12, 18, 22, 0, tzinfo=timezone.utc)
BLOCKED = {'error': {'code': 403, 'reason': 'challenge'}}
COMPETITIONS = {
    'league': {
        'italy': {'serie_a': {'tournament_id': 23}},
        'poland': {'ekstraklasa': {'tournament_id': 202}},
    },
}


def event(event_id, date, status='finished', score=(2, 1)):
    kickoff = datetime.strptime(f'{date} 18:00', '%Y-%m-%d %H:%M')
    payload = {
        'id': event_id,
        'startTimestamp': int(kickoff.timestamp()),
        'status': {'type': status},
        'season': {'name': 'Serie A 26/27'},
        'homeTeam': {'id': event_id * 10, 'name': f'Home {event_id}'},
        'awayTeam': {'id': event_id * 10 + 1, 'name': f'Away {event_id}'},
    }
    if status == 'finished':
        payload['homeScore'] = {'display': score[0], 'current': score[0]}
        payload['awayScore'] = {'display': score[1], 'current': score[1]}
    return payload


class FakeDriver:
    def __init__(self, respond):
        self.respond = respond
        self.endpoints = []

    def execute_async_script(self, _script, url, _headers):
        endpoint = re.sub(r'^https?://[^/]+(/api/v1)?', '', url)
        self.endpoints.append(endpoint)
        return self.respond(endpoint)

    def execute_script(self, _script):
        return None

    def get(self, _url):
        return None

    def quit(self):
        return None


class RefreshCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / 'data'
        self.reports = Path(tmp.name) / 'reports'
        for country, league in (('italy', 'serie_a'), ('poland', 'ekstraklasa')):
            (self.data / 'league' / country / league / 'raw').mkdir(parents=True)
        self.reports.mkdir()
        self.now = NOW
        self.respond = lambda endpoint: {'events': []}
        self.requests = []

    def driver_requests(self):
        return self.driver.endpoints

    def run_cli(self, *argv):
        driver = self.driver = FakeDriver(lambda endpoint: self.respond(endpoint))
        output = StringIO()
        code = 0
        with (
            patch.object(predict_today, 'DATA_DIR', self.data),
            patch.object(predict_today, 'REPORTS_DIR', self.reports),
            patch.object(predict_today, 'ACCESS_CONTEXT', None),
            patch.object(predict_today, '_warm_up_sofascore_session'),
            patch.object(sofascore, 'BASE_DIR', str(self.data)),
            patch.object(sofascore, 'COMPETITIONS', COMPETITIONS),
            patch.object(sofascore, 'create_stealth_driver', return_value=(driver, 'agent')),
            patch.object(refresh_backlog, 'utc_now', lambda: self.now),
            patch.dict(os.environ, {'SOFASCORE_API_DELAY': '0', 'SOFASCORE_API_JITTER': '0'}),
            patch('sys.argv', ['predict_today.py', *argv]),
            patch.object(predict_today, 'load_models', side_effect=AssertionError('models must not be loaded')),
            redirect_stdout(output),
        ):
            try:
                predict_today.main()
            except SystemExit as exc:
                code = exc.code or 0
        self.requests = driver.endpoints
        return code, output.getvalue()

    def write_report(self, date, statuses, name=None):
        settled = all(status in ('finished', 'postponed', 'canceled') for status in statuses)
        folder = self.reports / date
        folder.mkdir(exist_ok=True)
        (folder / f"predictions_{name or ('finished' if settled else 'unfinished')}.json").write_text(json.dumps({
            'date': date,
            'status': 'finished' if settled else 'unfinished',
            'summary': {},
            'matches': [
                {
                    'id': str(index), 'event_id': index, 'home_team': f'Home {index}', 'away_team': f'Away {index}',
                    'league': 'italy/serie_a', 'comp_type': 'league', 'status': status,
                    'start_time': '18:00', 'actual_result': 'HOME' if status == 'finished' else None,
                    'consensus': {'prediction': 'HOME', 'agreement_pct': 100.0}, 'predictions': {},
                }
                for index, status in enumerate(statuses, 1)
            ],
        }), encoding='utf-8')

    def plan(self, today='2026-12-18', **kwargs):
        return refresh_backlog.refresh_plan(self.reports, today, now=self.now, **kwargs)

    def state(self):
        return refresh_backlog.load_state(self.reports)


class BackfillTests(RefreshCase):
    def test_day_without_a_schedule_gets_results_but_no_forecasts(self):
        self.respond = lambda endpoint: (
            {'events': [event(1, '2026-12-14'), event(2, '2026-12-14', 'postponed')]} if '/23/' in endpoint else {'events': []}
        )
        code, output = self.run_cli('2026-12-14', '--backfill')

        self.assertEqual(code, 0, output)
        saved = json.loads((
            self.data / 'league/italy/serie_a/raw/upcoming/upcoming_scheduled_2026-12-14.json'
        ).read_text(encoding='utf-8'))
        self.assertEqual([(m['status'], m['home_score'], m['away_score']) for m in saved['matches']],
                         [('finished', 2, 1), ('postponed', None, None)])
        self.assertFalse([key for match in saved['matches'] for key in match if 'odds' in key])
        self.assertEqual(saved['features'], [])
        self.assertFalse((self.reports / '2026-12-14').exists())
        self.assertEqual(len(self.requests), 2)
        self.assertNotIn('2026-12-14', [day['date'] for day in self.plan()['backlog']])

    def test_backfill_keeps_fields_saved_before_the_match(self):
        path = self.data / 'league/italy/serie_a/raw/upcoming/upcoming_scheduled_2026-12-14.json'
        path.parent.mkdir()
        path.write_text(json.dumps({
            'metadata': {'season': 'Scheduled 2026-12-14'},
            'matches': [{'event_id': 1, 'date': '2026-12-14', 'status': 'upcoming', 'odds_home_win': 1.8,
                         'home_team': 'Home 1', 'away_team': 'Away 1', 'season': 'Serie A 26/27'}],
            'features': [{'event_id': 1, 'elo': 1500}],
        }), encoding='utf-8')
        self.respond = lambda endpoint: {'events': [event(1, '2026-12-14')] if '/23/' in endpoint else []}
        self.run_cli('2026-12-14', '--backfill')

        saved = json.loads(path.read_text(encoding='utf-8'))
        self.assertEqual(saved['matches'][0]['odds_home_win'], 1.8)
        self.assertEqual(saved['matches'][0]['status'], 'finished')
        self.assertEqual(saved['features'], [{'event_id': 1, 'elo': 1500}])

    def test_settled_match_survives_a_later_unfinished_snapshot(self):
        answers = [event(1, '2026-12-14'), event(2, '2026-12-14', 'inprogress')]
        self.respond = lambda endpoint: {'events': answers if '/23/' in endpoint else []}
        self.run_cli('2026-12-14', '--backfill')
        answers[:] = [event(1, '2026-12-14', 'notstarted'), event(2, '2026-12-14')]
        self.run_cli('2026-12-14', '--backfill')

        saved = json.loads((
            self.data / 'league/italy/serie_a/raw/upcoming/upcoming_scheduled_2026-12-14.json'
        ).read_text(encoding='utf-8'))
        self.assertEqual(
            {match['event_id']: (match['status'], match['home_score']) for match in saved['matches']},
            {1: ('finished', 2), 2: ('finished', 2)},
        )

    def test_open_report_is_settled_even_if_another_competition_gives_no_answer(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.respond = lambda endpoint: (
            {'events': [event(1, '2026-12-14')]} if '/23/scheduled' in endpoint
            else None if '/202/' in endpoint
            else {'error': {'code': 404, 'reason': 'Not Found'}}
        )
        _code, output = self.run_cli('2026-12-14', '--backfill')
        self.assertTrue((self.reports / '2026-12-14/predictions_finished.json').exists(), output)

    def test_block_during_backfill_sends_nothing_more(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.respond = lambda endpoint: BLOCKED
        code, _output = self.run_cli('2026-12-14', '--backfill')
        self.assertEqual((code, len(self.requests)), (1, 1))

    def test_confirmed_empty_day_is_closed_but_a_missing_answer_is_not(self):
        self.run_cli('2026-12-14', '--backfill')
        self.respond = lambda endpoint: None if '/202/' in endpoint else {'events': []}
        code, output = self.run_cli('2026-12-13', '--backfill')

        self.assertNotEqual(code, 0)
        self.assertNotIn('"status":"blocked"', output)
        open_days = [day['date'] for day in self.plan()['backlog']]
        self.assertNotIn('2026-12-14', open_days)
        self.assertIn('2026-12-13', open_days)

    def test_open_match_keeps_the_day_in_the_backlog(self):
        self.respond = lambda endpoint: {'events': [event(1, '2026-12-14', 'inprogress')] if '/23/' in endpoint else []}
        self.run_cli('2026-12-14', '--backfill')
        self.assertIn('2026-12-14', [day['date'] for day in self.plan()['backlog']])

    def test_existing_report_is_settled_without_changing_its_forecast(self):
        raw = self.data / 'league/italy/serie_a/raw/upcoming/upcoming_scheduled_2026-12-14.json'
        raw.parent.mkdir()
        raw.write_text(json.dumps({'metadata': {}, 'matches': [{
            'event_id': 1, 'date': '2026-12-14', 'time': '18:00', 'status': 'upcoming', 'season': 'Serie A 26/27',
            'home_team': 'Home 1', 'away_team': 'Away 1', 'home_team_id': 10, 'away_team_id': 11,
        }]}), encoding='utf-8')
        self.write_report('2026-12-14', ['upcoming'])
        path = self.reports / '2026-12-14/predictions_unfinished.json'
        report = json.loads(path.read_text(encoding='utf-8'))
        report['matches'][0]['predictions'] = {'XGBoost': {'prediction': 'AWAY'}}
        path.write_text(json.dumps(report), encoding='utf-8')
        self.respond = lambda endpoint: (
            {'events': [event(1, '2026-12-14')]} if endpoint.endswith('/scheduled-events/2026-12-14')
            else {'error': {'code': 404, 'reason': 'Not Found'}}
        )
        code, output = self.run_cli('2026-12-14', '--backfill')

        self.assertEqual(code, 0, output)
        match = json.loads((self.reports / '2026-12-14/predictions_finished.json').read_text(encoding='utf-8'))['matches'][0]
        self.assertEqual((match['status'], match['actual_score']), ('finished', '2-1'))
        self.assertEqual(match['predictions']['XGBoost']['prediction'], 'AWAY')
        self.assertNotIn('confirmed_lineups', match.get('prematch_forecasts') or {})

    def test_open_report_without_a_saved_schedule_still_asks_the_source(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.respond = lambda endpoint: (
            {'events': [event(1, '2026-12-14')]} if endpoint == '/unique-tournament/23/scheduled-events/2026-12-14'
            else {'error': {'code': 404, 'reason': 'Not Found'}}
        )
        code, output = self.run_cli('2026-12-14', '--backfill')

        self.assertEqual(code, 0, output)
        self.assertTrue(self.requests)
        self.assertTrue((self.reports / '2026-12-14/predictions_finished.json').exists(), output)

    def test_today_and_future_days_are_rejected_before_any_request(self):
        for date in ('2026-12-18', '2026-12-19'):
            with patch.object(refresh_backlog, 'local_today', return_value='2026-12-18'):
                code, _output = self.run_cli(date, '--backfill')
            self.assertEqual(code, 2)
            self.assertEqual(self.requests, [])


class DayClosingTests(RefreshCase):
    day = '2026-12-14'

    def waiting(self):
        return self.day in [day['date'] for day in self.plan()['backlog']]

    def backfill(self, serie_a, ekstraklasa=None):
        self.respond = lambda endpoint: serie_a if '/23/' in endpoint else (ekstraklasa or {'events': []})
        return self.run_cli(self.day, '--backfill')

    def test_error_or_malformed_schedule_does_not_confirm_the_day(self):
        for answer in (
            {'error': {'code': 422, 'reason': 'invalid date'}},
            {'error': {'code': 500, 'reason': 'Internal Server Error'}},
            {'error': 'broken'},
            {'missing': 'events'},
            {'events': None},
            {'events': {}},
            {'events': ['broken']},
            {'events': [{'id': 1}]},
            ['broken'],
        ):
            for serie_a, ekstraklasa in ((answer, answer), (answer, {'events': []}), ({'events': []}, answer)):
                with self.subTest(serie_a=serie_a, ekstraklasa=ekstraklasa):
                    code, output = self.backfill(serie_a, ekstraklasa)
                    self.assertEqual(code, 1, output)
                    self.assertTrue(self.waiting())

    def test_source_is_not_confirmed_by_malformed_schedules_only(self):
        for answer in ({'error': {'code': 422, 'reason': 'invalid date'}}, {'missing': 'events'}, {'events': None}):
            with self.subTest(answer=answer):
                self.backfill(answer, answer)
                self.assertIsNone(self.state().get('last_confirmed_at'))

    def test_optional_gap_at_another_endpoint_is_still_an_answer(self):
        scraper = sofascore.SofascoreSeleniumScraper(FakeDriver(lambda endpoint: {'error': {'code': 422, 'reason': 'x'}}))
        scraper.api_delay = 0
        scraper.get_api_data('/event/1/lineups')
        self.assertEqual(scraper.api_answer_count, 1)

    def test_empty_day_confirmed_by_every_league_is_closed(self):
        not_found = {'error': {'code': 404, 'reason': 'Not Found'}}
        self.assertEqual(self.backfill({'events': []}, not_found)[0], 0)
        self.assertFalse(self.waiting())

    def test_league_that_answered_is_saved_when_another_one_fails_or_is_blocked(self):
        path = self.data / 'league/italy/serie_a/raw/upcoming/upcoming_scheduled_2026-12-14.json'
        for answer in ({'missing': 'events'}, BLOCKED):
            with self.subTest(answer=answer):
                path.unlink(missing_ok=True)
                code, _output = self.backfill({'events': [event(1, self.day)]}, answer)
                self.assertEqual(code, 1)
                self.assertEqual(json.loads(path.read_text(encoding='utf-8'))['matches'][0]['status'], 'finished')
                self.assertTrue(self.waiting())

    def test_report_is_settled_from_the_league_that_answered_before_the_block(self):
        self.write_report(self.day, ['upcoming'])
        code, output = self.backfill({'events': [event(1, self.day)]}, BLOCKED)
        self.assertEqual((code, len(self.requests)), (1, 2), output)
        report = json.loads((self.reports / self.day / 'predictions_finished.json').read_text(encoding='utf-8'))
        self.assertEqual(report['matches'][0]['actual_result'], 'HOME')

    def test_match_missing_from_the_next_answer_keeps_the_day_open_until_its_result(self):
        self.backfill({'events': [event(1, self.day, 'inprogress')]})
        code, output = self.backfill({'events': []})
        self.assertEqual(code, 0, output)
        self.assertTrue(self.waiting())

        self.backfill({'events': []}, {'events': [event(2, self.day)]})
        self.assertTrue(self.waiting())

        self.backfill({'events': [event(1, self.day)]})
        self.assertFalse(self.waiting())
        self.assertFalse((self.reports / self.day).exists())

    def test_match_moved_to_another_day_does_not_hold_the_old_day(self):
        self.backfill({'events': [event(1, self.day, 'notstarted')]})
        for archive in (self.data / 'league/italy/serie_a/raw').glob('*.json'):
            saved = json.loads(archive.read_text(encoding='utf-8'))
            for match in saved['matches']:
                match['date'] = '2026-12-28'
            archive.write_text(json.dumps(saved), encoding='utf-8')
        self.backfill({'events': []})
        self.assertFalse(self.waiting())


class FailedAttemptTests(RefreshCase):
    def attempts(self, date='2026-12-14'):
        return self.state()['days'].get(date, {}).get('attempts', 0)

    def test_two_failing_dates_do_not_hold_both_places_every_night(self):
        for offset in range(1, 31):
            self.write_report((NOW - timedelta(days=offset)).strftime('%Y-%m-%d'), ['finished'])
        for date in ('2026-12-15', '2026-12-16', '2026-12-17'):
            (self.reports / date / 'predictions_finished.json').unlink()
        self.write_report('2026-12-18', ['finished'])
        self.write_report('2026-12-19', ['finished'])
        self.respond = lambda endpoint: (
            {'events': [event(1, '2026-12-15')] if '/23/' in endpoint else []} if endpoint.endswith('2026-12-15')
            else {'error': {'code': 422, 'reason': 'invalid date'}}
        )

        nights = []
        for number in range(3):
            self.now = NOW + timedelta(days=number)
            today = (NOW + timedelta(days=number)).strftime('%Y-%m-%d')
            steps = [step for step in self.plan(today)['steps'] if step['mode'] == '--backfill']
            nights.append([step['date'] for step in steps])
            for step in steps:
                self.run_cli(step['date'], step['mode'])

        self.assertEqual(nights, [
            ['2026-12-17', '2026-12-16'], ['2026-12-15', '2026-12-17'], ['2026-12-16', '2026-12-17'],
        ])
        self.assertEqual(
            [(day['date'], day['attempts']) for day in self.plan('2026-12-20')['backlog']],
            [('2026-12-17', 3), ('2026-12-16', 2)],
        )

    def test_every_failed_answer_counts_as_one_attempt_without_confirming_the_source(self):
        answers = [{'error': {'code': 422, 'reason': 'x'}}, {'missing': 'events'}, {'events': [None]}, None]
        for number, answer in enumerate(answers, 1):
            self.respond = lambda endpoint: answer
            self.assertEqual(self.run_cli('2026-12-14', '--backfill')[0], 1)
            self.assertEqual(self.attempts(), number)
            self.assertIsNone(self.state().get('last_confirmed_at'))
            self.assertIn('2026-12-14', [day['date'] for day in self.plan()['backlog']])

    def test_block_cooldown_and_skipped_day_keep_their_priority(self):
        self.respond = lambda endpoint: BLOCKED
        self.run_cli('2026-12-14', '--backfill')
        self.assertEqual((len(self.requests), self.attempts()), (1, 0))
        self.run_cli('2026-12-14', '--backfill')
        self.assertEqual((len(self.requests), self.attempts()), (0, 0))

        self.now = NOW + timedelta(hours=3)
        self.respond = lambda endpoint: BLOCKED if '/202/' in endpoint else {'events': []}
        self.run_cli('2026-12-14', '--backfill')
        self.assertEqual((len(self.requests), self.attempts()), (2, 0))

    def test_backfill_that_needs_two_sessions_is_one_attempt(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.respond = lambda endpoint: (
            {'events': [event(1, '2026-12-14', 'inprogress')] if '/23/' in endpoint else []}
            if '/scheduled-events/' in endpoint else {'error': {'code': 404, 'reason': 'Not Found'}}
        )
        self.run_cli('2026-12-14', '--backfill')
        schedules = [endpoint for endpoint in self.requests if '/23/scheduled-events/' in endpoint]
        self.assertGreater(len(schedules), 1)
        self.assertEqual(self.attempts(), 1)

    def test_block_in_the_second_session_keeps_the_priority(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.respond = lambda endpoint: (
            BLOCKED if len(self.driver_requests()) > 2
            else {'events': [event(1, '2026-12-14', 'inprogress')] if '/23/' in endpoint else []}
        )
        self.run_cli('2026-12-14', '--backfill')
        self.assertEqual((len(self.requests), self.attempts()), (3, 0))


class PartialScheduleTests(RefreshCase):
    day = '2026-12-14'

    def scrape(self, serie_a, ekstraklasa=()):
        self.respond = lambda endpoint: (
            {'error': {'code': 404, 'reason': 'Not Found'}} if '/scheduled-events/' not in endpoint
            else {'events': list(serie_a if '/23/' in endpoint else ekstraklasa)}
        )
        with (
            patch.object(predict_today, 'DATA_DIR', self.data),
            patch.object(sofascore, 'BASE_DIR', str(self.data)),
            patch.object(predict_today, '_team_history_for_match', return_value=[]),
            patch.dict(os.environ, {'SOFASCORE_API_DELAY': '0', 'SOFASCORE_API_JITTER': '0'}),
            redirect_stdout(StringIO()),
        ):
            scraper = sofascore.SofascoreSeleniumScraper(FakeDriver(lambda endpoint: self.respond(endpoint)))
            self.assertTrue(predict_today._scrape_scheduled_upcoming(scraper, self.day, COMPETITIONS, self.data))
            found = predict_today.find_matches_for_date(self.day)
        self.found = {match['event_id']: match['status'] for match in found}
        return scraper

    def saved(self, league='italy/serie_a'):
        data = json.loads((
            self.data / 'league' / league / f'raw/upcoming/upcoming_scheduled_{self.day}.json'
        ).read_text(encoding='utf-8'))
        ids = [match['event_id'] for match in data['matches']]
        self.assertEqual(data['metadata']['total_matches'], len(ids))
        self.assertEqual([feature['event_id'] for feature in data['features']], ids)
        for match, feature in zip(data['matches'], data['features']):
            self.assertEqual(feature['home_team'], match['home_team'])
        return {match['event_id']: match for match in data['matches']}

    def event(self, number, status='notstarted', **fields):
        return {**event(number, self.day, status), **fields}

    def test_match_left_out_of_a_partial_answer_stays_in_the_day(self):
        for broken in ({'id': 2}, None, 'broken'):
            with self.subTest(broken=broken):
                self.scrape([self.event(1), self.event(2)])
                scraper = self.scrape([self.event(1), broken])
                self.assertEqual(scraper.schedule_gaps, 1)
                self.assertEqual(set(self.saved()), {1, 2})
                self.assertEqual(self.found, {1: 'upcoming', 2: 'upcoming'})

        self.scrape([self.event(1), self.event(2, 'finished')])
        self.assertEqual(self.found, {1: 'upcoming', 2: 'finished'})
        self.assertFalse(list(self.reports.iterdir()))

    def test_partial_answer_updates_known_matches_and_adds_new_ones(self):
        self.scrape([self.event(1), self.event(2)])
        later = self.event(1)['startTimestamp'] + 3600
        self.scrape([self.event(1, startTimestamp=later), self.event(3), {'id': 2}], [self.event(7)])
        saved = self.saved()
        self.assertEqual(sorted(saved), [1, 2, 3])
        self.assertEqual(saved[1]['start_timestamp'], later)
        self.assertEqual(sorted(self.saved('poland/ekstraklasa')), [7])
        self.assertEqual(sorted(self.found), [1, 2, 3, 7])

    def test_partial_answer_does_not_take_back_a_result_but_accepts_a_postponement(self):
        self.scrape([self.event(1, 'finished'), self.event(2), self.event(3)])
        self.scrape([self.event(1), self.event(2, 'postponed'), {'id': 3}])
        saved = self.saved()
        self.assertEqual((saved[1]['status'], saved[1]['home_score'], saved[1]['away_score']), ('finished', 2, 1))
        self.assertEqual(self.found, {1: 'finished', 2: 'postponed', 3: 'upcoming'})

    def test_match_moved_by_a_partial_answer_leaves_the_day(self):
        self.scrape([self.event(1), self.event(2), self.event(3)])
        self.scrape([self.event(1), event(2, '2026-12-20', 'notstarted'), {'id': 3}])
        self.assertEqual(sorted(self.saved()), [1, 3])
        self.assertEqual(sorted(self.found), [1, 3])

    def test_complete_answer_replaces_the_schedule_also_next_to_a_partial_league(self):
        self.scrape([self.event(1), self.event(2)], [self.event(7), self.event(8)])
        self.scrape([self.event(1), {'id': 2}], [self.event(7)])
        self.assertEqual(sorted(self.saved()), [1, 2])
        self.assertEqual(sorted(self.saved('poland/ekstraklasa')), [7])
        self.assertEqual(sorted(self.found), [1, 2, 7])

        self.scrape([self.event(1)], [self.event(7)])
        self.assertEqual(sorted(self.found), [1, 7])

    def test_interrupted_write_keeps_the_previous_schedule(self):
        self.scrape([self.event(1), self.event(2)])
        before = self.saved()
        real_dump = json.dump

        def dump(payload, handle, **kwargs):
            if 'upcoming_scheduled_' in str(getattr(handle, 'name', '')):
                handle.write('{')
                raise OSError('interrupted')
            return real_dump(payload, handle, **kwargs)

        with patch.object(predict_today.json, 'dump', dump), self.assertRaises(OSError):
            self.scrape([self.event(1), self.event(3), {'id': 2}])
        self.assertEqual(self.saved(), before)
        self.assertEqual(len(list((self.data / 'league/italy/serie_a/raw/upcoming').iterdir())), 1)

    def test_partial_scrape_is_not_a_completed_step(self):
        series = ['2026-12-15', '2026-12-16', '2026-12-17']
        refresh_backlog.save_state(self.reports, {'days': {}, 'blocked_daily_runs': series})
        refresh_backlog.start_run(self.reports, '2026-12-18', [{'mode': '--scrape', 'date': self.day}], now=NOW)
        for broken, done, runs in (([{'id': 2}], [], series), ([self.event(2)], [f'--scrape {self.day}'], [])):
            self.respond = lambda endpoint: (
                {'error': {'code': 404, 'reason': 'Not Found'}} if '/scheduled-events/' not in endpoint
                else {'events': [self.event(1), *broken] if '/23/' in endpoint else []}
            )
            with (
                patch.object(predict_today, '_team_history_for_match', return_value=[]),
                self.assertRaisesRegex(AssertionError, 'models must not be loaded'),
            ):
                self.run_cli(self.day, '--scrape')
            self.assertEqual((self.state()['run']['done'], self.state()['blocked_daily_runs']), (done, runs))


class AccessTests(RefreshCase):
    def test_one_block_stops_the_rest_of_the_daily_run(self):
        self.respond = lambda endpoint: BLOCKED
        code, output = self.run_cli('2026-12-18', '--scrape')
        self.assertEqual((code, len(self.requests)), (1, 1), output)

        for argv in (['2026-12-19', '--scrape'], ['2026-12-17', '--update'], ['2026-12-14', '--backfill'], ['2026-12-18', '--refresh-lineups']):
            self.write_report('2026-12-18', ['upcoming'])
            code, output = self.run_cli(*argv)
            self.assertEqual((code, self.requests), (1, []), argv)
            self.assertIn('"status":"cooldown"', output)

    def test_block_while_fetching_odds_is_reported_and_stops_later_steps(self):
        self.respond = lambda endpoint: (
            BLOCKED if '/event/' in endpoint
            else {'events': [event(1, '2026-12-19', 'notstarted')] if '/23/' in endpoint else []}
        )
        with (
            patch.object(predict_today, 'predict_matches', return_value=[]),
            patch.object(predict_today, '_team_history_for_match', return_value=[]),
        ):
            with self.assertRaisesRegex(AssertionError, 'models must not be loaded'):
                self.run_cli('2026-12-19', '--scrape')
        self.assertIsNotNone(refresh_backlog.retry_after(self.state(), 'scrape', NOW))
        self.assertIsNotNone(self.state()['last_confirmed_at'])

    def test_next_daily_run_probes_once_even_while_lineups_wait(self):
        self.respond = lambda endpoint: BLOCKED
        self.run_cli('2026-12-18', '--scrape')
        self.now = NOW + timedelta(hours=23)
        refresh_backlog.record_access(self.reports, 'lineups', '2026-12-19', 1, 0, True, now=self.now)
        self.now += timedelta(minutes=15)
        self.run_cli('2026-12-19', '--scrape')
        self.assertEqual(len(self.requests), 1)

    def test_lineup_attempts_get_rarer_and_a_confirmed_answer_resets_them(self):
        waits = []
        now = NOW
        for _ in range(4):
            refresh_backlog.record_access(self.reports, 'lineups', '2026-12-18', 1, 0, True, now=now)
            until = refresh_backlog.retry_after(self.state(), 'lineups', now)
            waits.append((until - now) / timedelta(hours=1))
            now = until
        self.assertEqual(waits, [2.75, 5.75, 11.75, 11.75])

        refresh_backlog.record_access(self.reports, 'lineups', '2026-12-18', 12, 12, False, now=now)
        self.assertIsNone(refresh_backlog.retry_after(self.state(), 'lineups', now))
        self.assertEqual(self.state()['blocked_streak'], 0)

    def test_step_without_a_request_is_not_a_confirmation(self):
        self.write_report('2026-12-14', ['finished'])
        code, output = self.run_cli('2026-12-14', '--update')
        self.assertEqual((code, self.requests), (0, []), output)
        self.assertIsNone(self.state().get('last_confirmed_at'))

    def test_update_during_the_pause_still_settles_the_report_from_local_data(self):
        raw = self.data / 'league/italy/serie_a/raw/serie_a_26_27.json'
        raw.write_text(json.dumps({'metadata': {'season': 'Serie A 26/27'}, 'matches': [{
            'event_id': 1, 'date': '2026-12-14', 'time': '18:00', 'status': 'finished', 'season': 'Serie A 26/27',
            'home_team': 'Home 1', 'away_team': 'Away 1', 'home_score': 2, 'away_score': 1,
        }]}), encoding='utf-8')
        self.write_report('2026-12-14', ['upcoming', 'upcoming'])
        self.respond = lambda endpoint: BLOCKED
        self.run_cli('2026-12-18', '--scrape')
        code, output = self.run_cli('2026-12-14', '--update')

        self.assertEqual((code, self.requests), (0, []), output)
        self.assertIn('"status":"cooldown"', output)
        report = json.loads((self.reports / '2026-12-14/predictions_unfinished.json').read_text(encoding='utf-8'))
        self.assertEqual([match['status'] for match in report['matches']], ['finished', 'unknown'])

    def test_ignore_cooldown_lets_the_user_retry_by_hand(self):
        self.respond = lambda endpoint: BLOCKED
        self.run_cli('2026-12-18', '--scrape')
        self.run_cli('2026-12-18', '--scrape', '--ignore-cooldown')
        self.assertEqual(len(self.requests), 1)

    def test_three_blocked_daily_runs_raise_an_alert_until_a_scrape_succeeds(self):
        for day in range(3):
            now = NOW + timedelta(days=day)
            refresh_backlog.record_access(self.reports, 'update', '2026-12-17', 40, 40, False, now=now)
            refresh_backlog.record_access(self.reports, 'scrape', '2026-12-18', 1, 0, True, now=now)
        alerts = refresh_backlog.alerts(self.state(), now)
        self.assertTrue(any('3 daily runs in a row' in alert for alert in alerts), alerts)

        now += timedelta(days=1)
        for target in ('2026-12-21', '2026-12-22', '2026-12-23'):
            refresh_backlog.record_access(self.reports, 'scrape', target, 30, 30, False, now=now)
        self.assertEqual(refresh_backlog.alerts(self.state(), now), [])

    def test_blocked_evening_attempt_does_not_cancel_the_nightly_run(self):
        self.respond = lambda endpoint: BLOCKED
        self.run_cli('2026-12-18', '--scrape')
        self.now = NOW + timedelta(hours=4)
        self.run_cli('2026-12-19', '--scrape')
        self.assertEqual(len(self.requests), 1)

    def test_nights_that_never_reach_tomorrow_count_as_blocked(self):
        for day in range(3):
            now = NOW + timedelta(days=day)
            today = (now.astimezone()).strftime('%Y-%m-%d')
            tomorrow = (now + timedelta(days=1)).astimezone().strftime('%Y-%m-%d')
            refresh_backlog.record_access(self.reports, 'scrape', today, 30, 30, False, now=now)
            refresh_backlog.record_access(self.reports, 'scrape', tomorrow, 1, 0, True, now=now)
        self.assertTrue(any('daily runs in a row' in alert for alert in refresh_backlog.alerts(self.state(), now)))

    def test_first_block_ever_is_not_an_alert_yet(self):
        refresh_backlog.record_access(self.reports, 'lineups', '2026-12-18', 1, 0, True, now=NOW)
        self.assertEqual(refresh_backlog.alerts(self.state(), NOW), [])
        self.assertTrue(refresh_backlog.alerts(self.state(), NOW + timedelta(hours=24)))

    def night(self, number, steps, start=True):
        now = NOW + timedelta(days=number)
        today = now.date()
        day = lambda shift: (today + timedelta(days=shift)).isoformat()
        if start:
            refresh_backlog.start_run(self.reports, day(0), [
                {'mode': mode, 'date': day(shift)} for mode, shift, *_ in steps
            ], now=now)
        for index, (mode, shift, requests, answered, blocked) in enumerate(steps):
            refresh_backlog.record_access(
                self.reports, mode.lstrip('-'), day(shift), requests, answered, blocked,
                now=now + timedelta(minutes=40 * index),
            )
        return self.state()['blocked_daily_runs'], now + timedelta(minutes=40 * len(steps))

    OK = [('--scrape', shift, 30, 30, False) for shift in range(3)]

    def test_block_late_in_the_run_keeps_the_series(self):
        late = {
            'third scrape': [*self.OK[:2], ('--scrape', 2, 1, 0, True)],
            'update': [*self.OK, ('--update', -1, 5, 4, True)],
            'backfill': [*self.OK, ('--update', -1, 5, 5, False), ('--backfill', -5, 1, 0, True)],
        }
        for name, steps in late.items():
            for planned in (False, True):
                with self.subTest(block=name, planned=planned):
                    refresh_backlog.save_state(self.reports, {'days': {}})
                    for number in range(3):
                        runs, now = self.night(number, steps, planned)
                        self.assertEqual(len(runs), number + 1)
                    self.assertEqual(runs, ['2026-12-18', '2026-12-19', '2026-12-20'])
                    self.assertIn('Sofascore blocked 3 daily runs in a row since 2026-12-18.', refresh_backlog.alerts(self.state(), now))

                    runs, now = self.night(3, self.OK, planned)
                    self.assertEqual((runs, refresh_backlog.alerts(self.state(), now)), ([], []))

    def test_incomplete_run_neither_extends_nor_clears_the_series(self):
        self.night(0, [('--scrape', 0, 1, 0, True)])
        for steps in (self.OK[:2], [*self.OK[:2], ('--scrape', 2, 5, 0, False)]):
            self.assertEqual(self.night(1, steps, start=False)[0], ['2026-12-18'])

    def test_planned_run_is_complete_only_after_its_last_step(self):
        self.night(0, [('--scrape', 0, 1, 0, True)])
        now = NOW + timedelta(days=1)
        steps = [{'mode': '--scrape', 'date': '2026-12-19'}, {'mode': '--update', 'date': '2026-12-18'}]
        refresh_backlog.start_run(self.reports, '2026-12-19', steps, now=now)
        refresh_backlog.record_access(self.reports, 'scrape', '2026-12-19', 30, 30, False, now=now)
        self.assertEqual(self.state()['blocked_daily_runs'], ['2026-12-18'])
        refresh_backlog.record_access(self.reports, 'update', '2026-12-18', 0, 0, False, now=now)
        self.assertEqual(self.state()['blocked_daily_runs'], [])

    def test_step_with_an_unconfirmed_league_or_spent_budget_does_not_clear_the_series(self):
        malformed = lambda endpoint: {'events': []} if '/23/' in endpoint else {'missing': 'events'}
        for respond, budget, expected in (
            (malformed, '90', ['2026-12-17']),
            (lambda endpoint: {'events': []}, '1', ['2026-12-17']),
            (lambda endpoint: {'events': []}, '90', []),
        ):
            with self.subTest(budget=budget, expected=expected):
                refresh_backlog.save_state(self.reports, {'days': {}, 'blocked_daily_runs': ['2026-12-17']})
                refresh_backlog.start_run(self.reports, '2026-12-18', [{'mode': '--backfill', 'date': '2026-12-14'}], now=NOW)
                self.respond = respond
                with patch.dict(os.environ, {'SOFASCORE_MAX_API_REQUESTS': budget}):
                    self.run_cli('2026-12-14', '--backfill')
                self.assertEqual(self.state()['blocked_daily_runs'], expected)

    def start_blocked_run(self):
        self.runs = ['2026-12-15', '2026-12-16', '2026-12-17']
        refresh_backlog.save_state(self.reports, {
            'days': {}, 'blocked_daily_runs': self.runs, 'last_confirmed_at': '2026-12-14T22:00:00+00:00',
        })
        refresh_backlog.start_run(self.reports, '2026-12-18', [{'mode': '--backfill', 'date': '2026-12-14'}], now=NOW)

    def test_broken_events_confirm_neither_the_step_nor_the_source(self):
        good = {'events': [event(2, '2026-12-14')]}
        path = self.data / 'league/poland/ekstraklasa/raw/upcoming/upcoming_scheduled_2026-12-14.json'
        for broken in (None, 'broken', {'id': 1}, {**event(1, '2026-12-14'), 'homeTeam': None}):
            for other, confirmed in (({'events': [broken]}, '2026-12-14T22:00:00+00:00'), (good, NOW.isoformat())):
                with self.subTest(broken=broken, one_good_league=other is good):
                    path.unlink(missing_ok=True)
                    self.start_blocked_run()
                    self.respond = lambda endpoint: {'events': [broken]} if '/23/' in endpoint else other
                    code, output = self.run_cli('2026-12-14', '--backfill')
                    state = self.state()
                    self.assertEqual(code, 1, output)
                    self.assertEqual(state['run']['done'], [])
                    self.assertEqual(state['blocked_daily_runs'], self.runs)
                    self.assertEqual(state['last_confirmed_at'], confirmed)
                    self.assertEqual(path.exists(), other is good)

        self.start_blocked_run()
        self.respond = lambda endpoint: {'events': []}
        self.assertEqual(self.run_cli('2026-12-14', '--backfill')[0], 0)
        self.assertEqual(self.state()['blocked_daily_runs'], [])

    def test_readable_events_next_to_a_broken_one_are_kept(self):
        self.start_blocked_run()
        self.respond = lambda endpoint: {'events': [None, event(1, '2026-12-14')] if '/23/' in endpoint else []}
        self.assertEqual(self.run_cli('2026-12-14', '--backfill')[0], 1)
        self.assertTrue((self.data / 'league/italy/serie_a/raw/upcoming/upcoming_scheduled_2026-12-14.json').exists())
        self.assertEqual(self.state()['blocked_daily_runs'], self.runs)

    def test_second_session_without_a_request_keeps_the_confirmed_step(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.start_blocked_run()
        self.respond = lambda endpoint: {'events': [event(1, '2026-12-14', 'postponed')] if '/23/' in endpoint else []}
        code, output = self.run_cli('2026-12-14', '--backfill')
        self.assertEqual((code, len(self.requests)), (0, 2), output)
        self.assertIn('No matches requiring update found.', output)
        self.assertEqual((self.state()['run']['done'], self.state()['blocked_daily_runs']), (['--backfill 2026-12-14'], []))
        self.assertEqual(self.state()['days'].get('2026-12-14', {}).get('attempts'), 1)

    def test_second_session_does_not_complete_a_step_with_a_broken_league(self):
        self.write_report('2026-12-14', ['upcoming'])
        self.start_blocked_run()
        self.respond = lambda endpoint: (
            {'error': {'code': 404, 'reason': 'Not Found'}} if '/scheduled-events/' not in endpoint
            else {'events': [event(1, '2026-12-14')]} if '/23/' in endpoint else {'events': [None]}
        )
        self.run_cli('2026-12-14', '--backfill')
        self.assertGreater(len(self.requests), 2)
        self.assertEqual((self.state()['run']['done'], self.state()['blocked_daily_runs']), ([], self.runs))

    def test_update_with_nothing_to_ask_completes_the_planned_step(self):
        self.write_report('2026-12-17', ['finished'])
        steps = [{'mode': '--update', 'date': '2026-12-17'}]
        refresh_backlog.start_run(self.reports, '2026-12-18', steps, now=NOW)
        self.run_cli('2026-12-17', '--update')
        self.assertEqual(self.requests, [])
        self.assertEqual(self.state()['run']['done'], ['--update 2026-12-17'])
        self.assertIsNone(self.state().get('last_confirmed_at'))

    def test_lineups_do_not_belong_to_a_daily_run(self):
        self.night(0, [('--scrape', 0, 1, 0, True)])
        refresh_backlog.record_access(self.reports, 'lineups', '2026-12-18', 9, 9, False, now=NOW + timedelta(hours=1))
        self.assertEqual(self.state()['blocked_streak'], 0)
        self.assertEqual(self.state()['blocked_daily_runs'], ['2026-12-18'])

    def test_day_without_an_answer_is_an_alert_also_without_a_block(self):
        refresh_backlog.record_access(self.reports, 'scrape', '2026-12-18', 5, 5, False, now=NOW)
        later = NOW + timedelta(hours=25)
        refresh_backlog.record_access(self.reports, 'scrape', '2026-12-19', 5, 0, False, now=later)
        self.assertEqual(self.state()['blocked_streak'], 0)
        self.assertEqual(refresh_backlog.alerts(self.state(), later), ['No confirmed Sofascore answer for at least 24 hours.'])

    def test_alerts_match_the_cases_shared_with_the_admin_panel(self):
        shared = json.loads((Path(__file__).parent / 'fixtures/source_health_cases.json').read_text(encoding='utf-8'))
        now = datetime.fromisoformat(shared['now'])
        for case in shared['cases']:
            with self.subTest(case['name']):
                refresh_backlog.save_state(self.reports, case['state'])
                self.assertEqual(refresh_backlog.alerts(self.state(), now), case['alerts'])

    def test_a_day_without_a_confirmed_answer_raises_an_alert(self):
        refresh_backlog.record_access(self.reports, 'lineups', '2026-12-18', 5, 5, False, now=NOW)
        refresh_backlog.record_access(self.reports, 'lineups', '2026-12-18', 1, 0, True, now=NOW + timedelta(hours=1))
        self.assertEqual(refresh_backlog.alerts(self.state(), NOW + timedelta(hours=23)), [])
        self.assertTrue(refresh_backlog.alerts(self.state(), NOW + timedelta(hours=25)))


class PlanTests(RefreshCase):
    def complete_days(self, first, last):
        day = datetime.strptime(first, '%Y-%m-%d')
        while day.strftime('%Y-%m-%d') <= last:
            self.write_report(day.strftime('%Y-%m-%d'), ['finished'])
            day += timedelta(days=1)

    def test_new_days_come_first_and_backlog_is_limited(self):
        self.complete_days('2026-11-18', '2026-12-11')
        self.write_report('2026-12-16', ['finished', 'finished'])
        self.write_report('2026-12-17', ['upcoming', 'finished'])
        plan = self.plan()

        self.assertEqual([(step['mode'], step['date']) for step in plan['steps']], [
            ('--scrape', '2026-12-18'), ('--scrape', '2026-12-19'), ('--scrape', '2026-12-20'),
            ('--update', '2026-12-17'), ('--update', '2026-12-16'),
            ('--backfill', '2026-12-15'), ('--backfill', '2026-12-14'),
        ])
        self.assertEqual([(day['date'], day['kind']) for day in plan['backlog']], [
            ('2026-12-17', 'results'), ('2026-12-15', 'schedule'), ('2026-12-14', 'schedule'),
            ('2026-12-13', 'schedule'), ('2026-12-12', 'schedule'),
        ])

    def test_unresolved_day_stays_after_leaving_the_update_window_and_the_lookback(self):
        self.complete_days('2026-11-18', '2027-02-10')
        self.write_report('2026-12-17', ['upcoming'])
        (self.reports / '2026-12-17/predictions_finished.json').unlink()
        self.plan()
        later = self.plan('2027-02-10')
        self.assertEqual([day['date'] for day in later['backlog']], ['2026-12-17'])
        self.assertIn(('--backfill', '2026-12-17'), [(step['mode'], step['date']) for step in later['steps']])

        self.write_report('2026-12-17', ['postponed'])
        (self.reports / '2026-12-17/predictions_unfinished.json').unlink()
        self.assertEqual(self.plan('2027-02-10')['backlog'], [])

    def test_a_day_that_never_settles_gives_way_to_other_days(self):
        self.complete_days('2026-11-18', '2026-12-11')
        for _ in range(2):
            refresh_backlog.record_access(self.reports, 'backfill', '2026-12-15', 2, 2, False, now=NOW)
        refresh_backlog.record_access(self.reports, 'backfill', '2026-12-17', 1, 0, True, now=NOW)
        backfills = [step['date'] for step in self.plan()['steps'] if step['mode'] == '--backfill']
        self.assertEqual(backfills, ['2026-12-17', '2026-12-16'])

    def test_lost_or_damaged_state_rebuilds_the_backlog_from_reports(self):
        self.complete_days('2026-11-18', '2026-12-16')
        self.write_report('2026-12-17', ['unknown'])
        (self.reports / '2026-12-17/predictions_finished.json').unlink(missing_ok=True)
        expected = self.plan()['backlog']
        path = self.reports / refresh_backlog.STATE_FILENAME
        path.write_text(path.read_text(encoding='utf-8')[:20], encoding='utf-8')
        with redirect_stdout(StringIO()):
            self.assertEqual(self.plan()['backlog'], expected)

    def remember_old_days(self):
        self.complete_days('2026-11-19', '2026-12-18')
        self.write_report('2026-11-18', ['unknown'])
        self.assertEqual([day['date'] for day in self.plan()['backlog']], ['2026-11-18'])
        refresh_backlog.record_access(self.reports, 'backfill', '2026-11-10', 2, 1, False, now=NOW)

    def waiting(self, today='2026-12-19'):
        with redirect_stderr(StringIO()):
            return [day['date'] for day in self.plan(today)['backlog']]

    def test_remembered_days_survive_a_damaged_state_file(self):
        self.remember_old_days()
        self.assertEqual(self.waiting(), ['2026-11-18', '2026-11-10'])
        path = self.reports / refresh_backlog.STATE_FILENAME
        for damage in ('{', '', '[]', '{}', '{"days": []}', None):
            with self.subTest(damage=damage):
                path.unlink() if damage is None else path.write_text(damage, encoding='utf-8')
                self.assertEqual(self.waiting(), ['2026-11-18', '2026-11-10'])
                self.assertIsNone(self.state().get('history_lost_at'))

    def test_old_archive_days_are_not_pulled_in(self):
        self.remember_old_days()
        self.write_report('2026-10-01', ['unknown'])
        self.assertNotIn('2026-10-01', self.waiting())

    def test_loss_of_both_files_is_reported_and_not_called_a_recovery(self):
        self.remember_old_days()
        for name in (refresh_backlog.STATE_FILENAME, refresh_backlog.BACKUP_FILENAME):
            (self.reports / name).write_text('{', encoding='utf-8')
        with redirect_stderr(StringIO()):
            plan = self.plan('2026-12-19')
        self.assertEqual(plan['backlog'], [])
        self.assertEqual(plan['alerts'], [
            'The saved backlog was damaged on 2026-12-18. Open days older than 30 days may be missing from it.'
        ])

    def test_damaged_fields_do_not_stop_the_plan(self):
        self.complete_days('2026-11-18', '2026-12-17')
        path = self.reports / refresh_backlog.STATE_FILENAME
        for entry in (None, [], 'x', {'attempts': 'x'}, {'attempts': None}, {'attempts': -3}, {'attempts': True}, {'attempts': [1]}):
            with self.subTest(entry=entry):
                (self.reports / refresh_backlog.BACKUP_FILENAME).unlink(missing_ok=True)
                path.write_text(json.dumps({
                    'days': {'2026-12-14': entry, '2026-11-01': entry, 'broken': entry},
                    'blocked_streak': 'x', 'blocked_daily_runs': 'x', 'run': 'x',
                }), encoding='utf-8')
                self.assertEqual(
                    [(day['date'], day['attempts']) for day in self.plan()['backlog']], [('2026-11-01', 0)],
                )
                refresh_backlog.record_access(self.reports, 'backfill', '2026-11-01', 2, 2, False, now=NOW)
                self.assertEqual(self.state()['days']['2026-11-01']['attempts'], 1)

    def test_repeating_an_interrupted_write_loses_and_doubles_nothing(self):
        self.remember_old_days()
        real_replace = os.replace
        for survives in (0, 1):
            with self.subTest(survives=survives):
                before = self.state()['days']['2026-11-10'].get('attempts', 0)
                calls = []

                def replace(source, target):
                    calls.append(target)
                    if len(calls) > survives:
                        raise OSError('interrupted')
                    real_replace(source, target)

                with patch.object(refresh_backlog.os, 'replace', replace), self.assertRaises(OSError):
                    refresh_backlog.record_access(self.reports, 'backfill', '2026-11-10', 2, 1, False, now=NOW)
                self.assertEqual(self.waiting(), ['2026-11-18', '2026-11-10'])
                refresh_backlog.record_access(self.reports, 'backfill', '2026-11-10', 2, 1, False, now=NOW)
                self.assertEqual(self.state()['days']['2026-11-10']['attempts'], before + 1)

    def test_interrupted_write_leaves_the_previous_state(self):
        refresh_backlog.record_access(self.reports, 'scrape', '2026-12-18', 5, 5, False, now=NOW)
        before = self.state()
        with patch.object(refresh_backlog.os, 'replace', side_effect=OSError('interrupted')):
            with self.assertRaises(OSError):
                refresh_backlog.record_access(self.reports, 'scrape', '2026-12-18', 1, 0, True, now=NOW)
        self.assertEqual(self.state(), before)

    def test_unresolved_old_day_does_not_stop_new_days_when_the_source_works(self):
        self.complete_days('2026-11-18', '2026-12-13')
        self.respond = lambda endpoint: None if '2026-12-14' in endpoint else {'events': []}
        results = {}
        for step in self.plan(days_ahead=0)['steps']:
            if step['mode'] == '--scrape':
                continue
            results[step['date']] = self.run_cli(step['date'], step['mode'])[0]
        self.run_cli('2026-12-14', '--backfill')
        self.run_cli('2026-12-15', '--backfill')
        self.assertIsNone(refresh_backlog.retry_after(self.state(), 'scrape', NOW))
        self.assertEqual(results, {'2026-12-17': 0, '2026-12-16': 0})
        self.assertEqual([day['date'] for day in self.plan()['backlog']], ['2026-12-14'])


if __name__ == '__main__':
    unittest.main()
