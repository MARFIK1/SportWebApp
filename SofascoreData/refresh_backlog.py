"""
Days that still need results, and when Sofascore may be asked again after a block.

Usage:
    python refresh_backlog.py plan      # Ordered steps for a daily run, as JSON
    python refresh_backlog.py status    # Open days and source alerts

New gaps are looked for in the reports of the last 30 days. A day found once stays in
the state file until it is settled. The state is saved in two files, so one damaged
file loses nothing; the loss of both is reported, because older days cannot be rebuilt.
"""

import argparse
import json
import os
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional

SCRIPT_DIR = Path(__file__).parent
REPORTS_DIR = Path(os.environ.get('SOFASCORE_REPORTS_DIR', SCRIPT_DIR / 'reports')).resolve()

sys.path.insert(0, str(SCRIPT_DIR))

from sofascore.utils import is_finished_match, is_inactive_match

STATE_FILENAME = '.refresh-state.json'
BACKUP_FILENAME = '.refresh-state.backup.json'
LOOKBACK_DAYS = 30
BACKFILLS_PER_RUN = 2
# Long enough for the rest of one daily run, short enough for the next one to try again.
DAILY_RETRY_HOURS = 2
LINEUP_RETRY_HOURS = (3, 6, 12)
# Keeps an hourly task from missing its slot by a few seconds.
RETRY_SLACK = timedelta(minutes=15)
BLOCKED_RUNS_ALERT = 3
UNCONFIRMED_ALERT = timedelta(hours=24)
HISTORY_LOST_ALERT = timedelta(days=7)
# Steps closer than this belong to one daily run, also after midnight.
RUN_GAP = timedelta(hours=2)
DEFAULT_DAYS_AHEAD = 2


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def local_today(now: Optional[datetime] = None) -> str:
    return (now or utc_now()).astimezone().strftime('%Y-%m-%d')


def _shift(day: str, days: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


def _parse_time(value) -> Optional[datetime]:
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed.tzinfo else None


def _is_day(value) -> bool:
    try:
        return date.fromisoformat(value).isoformat() == value
    except (TypeError, ValueError):
        return False


def _count(value) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def _strings(value) -> List[str]:
    return [item for item in value if isinstance(item, str)] if isinstance(value, list) else []


def _clean_run(run) -> Optional[Dict]:
    if not isinstance(run, dict) or not _is_day(run.get('date')) or not _parse_time(run.get('last_at')):
        return None
    return {
        'date': run['date'],
        'last_at': run['last_at'],
        'steps': _strings(run.get('steps')),
        'done': _strings(run.get('done')),
        'blocked': run.get('blocked') is True,
        'previous': [day for day in _strings(run.get('previous')) if _is_day(day)],
    }


def _read_state(path: Path) -> Optional[Dict]:
    try:
        state = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(state, dict) or not isinstance(state.get('days'), dict):
            raise ValueError('no saved days')
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        print(f'[WARN] {path.name} is unreadable: {exc}', file=sys.stderr)
        return None
    state['blocked_streak'] = _count(state.get('blocked_streak'))
    state['blocked_daily_runs'] = sorted({day for day in _strings(state.get('blocked_daily_runs')) if _is_day(day)})
    state['run'] = _clean_run(state.get('run'))
    return state


def load_state(reports_dir, now: Optional[datetime] = None) -> Dict:
    paths = [Path(reports_dir) / name for name in (STATE_FILENAME, BACKUP_FILENAME)]
    copies = [copy for copy in map(_read_state, paths) if copy]
    if not copies:
        state = {'days': {}}
        if any(path.exists() for path in paths):
            state['history_lost_at'] = (now or utc_now()).isoformat()
        return state

    days = {}
    for copy in reversed(copies):
        for day, saved in copy['days'].items():
            if not _is_day(day):
                continue
            if isinstance(saved, dict):
                days[day] = {**saved, 'attempts': _count(saved.get('attempts'))}
            else:
                days.setdefault(day, {})
    return {**copies[0], 'days': days}


def save_state(reports_dir, state: Dict):
    Path(reports_dir).mkdir(parents=True, exist_ok=True)
    for name in (BACKUP_FILENAME, STATE_FILENAME):
        path = Path(reports_dir) / name
        temporary = path.with_name(path.name + '.tmp')
        with open(temporary, 'w', encoding='utf-8') as f:
            json.dump(state, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, path)


def retry_after(state: Dict, mode: str, now: Optional[datetime] = None) -> Optional[datetime]:
    key = 'lineup_retry_at' if mode == 'lineups' else 'daily_retry_at'
    until = _parse_time(state.get(key))
    return until if until and until > (now or utc_now()) else None


def _new_run(state: Dict, day: str, steps: List[str], now: datetime) -> Dict:
    return {
        'date': day,
        'last_at': now.isoformat(),
        'steps': steps,
        'done': [],
        'blocked': False,
        'previous': state.get('blocked_daily_runs') or [],
    }


def start_run(reports_dir, today: str, steps: List[Dict], now: Optional[datetime] = None):
    now = now or utc_now()
    state = load_state(reports_dir, now)
    state['run'] = _new_run(state, today, [f"{step['mode']} {step['date']}" for step in steps], now)
    save_state(reports_dir, state)


def _record_run_step(state: Dict, step: str, done: Optional[bool], blocked: bool, now: datetime):
    run = state.get('run')
    if not run or not timedelta(0) <= now - _parse_time(run['last_at']) <= RUN_GAP:
        run = _new_run(state, local_today(now), [], now)
    run['last_at'] = now.isoformat()
    run['blocked'] = run['blocked'] or blocked
    if done is not None:
        run['done'] = [other for other in run['done'] if other != step] + ([step] if done else [])
    state['run'] = run

    expected = run['steps'] or [f"--scrape {_shift(run['date'], days)}" for days in range(DEFAULT_DAYS_AHEAD + 1)]
    if run['blocked']:
        state['blocked_daily_runs'] = sorted({*run['previous'], run['date']})
    elif set(expected) <= set(run['done']):
        state['blocked_daily_runs'] = []
    else:
        state['blocked_daily_runs'] = run['previous']


def record_access(
    reports_dir,
    mode: str,
    target_date: str,
    requests: int,
    answered: int,
    blocked: bool,
    now: Optional[datetime] = None,
    complete: bool = True,
    attempt_counted: bool = False,
) -> bool:
    """Save what one source session showed. Returns whether this step counts as an attempt."""
    now = now or utc_now()
    state = load_state(reports_dir, now)
    if mode != 'lineups':
        if requests > 0:
            done = complete and answered > 0
        else:
            done = True if mode == 'update' else None
        _record_run_step(state, f'--{mode} {target_date}', done, blocked, now)
    if requests <= 0:
        save_state(reports_dir, state)
        return attempt_counted
    state.setdefault('first_attempt_at', now.isoformat())
    if answered:
        state['last_confirmed_at'] = now.isoformat()
        state['blocked_streak'] = 0
        state['lineup_retry_at'] = None
        state['daily_retry_at'] = None

    if blocked:
        streak = state.get('blocked_streak', 0) + 1
        hours = LINEUP_RETRY_HOURS[min(streak, len(LINEUP_RETRY_HOURS)) - 1]
        state['blocked_streak'] = streak
        state['last_blocked_at'] = now.isoformat()
        state['lineup_retry_at'] = (now + timedelta(hours=hours) - RETRY_SLACK).isoformat()
        if mode != 'lineups':
            state['daily_retry_at'] = (now + timedelta(hours=DAILY_RETRY_HOURS)).isoformat()

    # A failed answer is an attempt too, so other days go first; a block says nothing about the day.
    attempted = not blocked and mode in ('update', 'backfill')
    if attempted != attempt_counted:
        day = state['days'].setdefault(target_date, {})
        day['attempts'] = max(0, day.get('attempts', 0) + (1 if attempted else -1))
    save_state(reports_dir, state)
    return attempted


def close_day(reports_dir, target_date: str):
    state = load_state(reports_dir)
    state['days'].setdefault(target_date, {})['closed'] = True
    save_state(reports_dir, state)


def alerts(state: Dict, now: Optional[datetime] = None) -> List[str]:
    now = now or utc_now()
    found = []
    blocked_runs = state.get('blocked_daily_runs') or []
    if len(blocked_runs) >= BLOCKED_RUNS_ALERT:
        found.append(f'Sofascore blocked {len(blocked_runs)} daily runs in a row since {blocked_runs[0]}.')
    since = _parse_time(state.get('last_confirmed_at')) or _parse_time(state.get('first_attempt_at'))
    if since and now - since >= UNCONFIRMED_ALERT:
        found.append('No confirmed Sofascore answer for at least 24 hours.')
    lost = _parse_time(state.get('history_lost_at'))
    if lost and now - lost < HISTORY_LOST_ALERT:
        found.append(
            f'The saved backlog was damaged on {lost.astimezone(timezone.utc):%Y-%m-%d}. '
            f'Open days older than {LOOKBACK_DAYS} days may be missing from it.'
        )
    return found


def _report_matches(reports_dir: Path, day: str) -> Optional[List[Dict]]:
    for status in ('finished', 'unfinished'):
        for path in (
            reports_dir / day / f'predictions_{status}.json',
            reports_dir / f'predictions_{day}_{status}.json',
        ):
            try:
                report = json.loads(path.read_text(encoding='utf-8'))
            except (OSError, ValueError):
                continue
            if isinstance(report, dict) and isinstance(report.get('matches'), list):
                return report['matches']
    return None


def open_days(reports_dir, state: Dict, today: str) -> List[Dict]:
    reports_dir = Path(reports_dir)
    candidates = {_shift(today, -days) for days in range(1, LOOKBACK_DAYS + 1)}
    candidates.update(day for day in state['days'] if day < today)
    found = []
    for day in sorted(candidates, reverse=True):
        saved = state['days'].get(day, {})
        matches = _report_matches(reports_dir, day)
        if matches is None:
            if saved.get('closed'):
                continue
            kind, unresolved = 'schedule', None
        else:
            unresolved = sum(not (is_finished_match(match) or is_inactive_match(match)) for match in matches)
            if not unresolved:
                continue
            kind = 'results'
        found.append({
            'date': day,
            'kind': kind,
            'open_matches': unresolved,
            'attempts': saved.get('attempts', 0),
        })
    return found


def refresh_plan(
    reports_dir,
    today: str,
    days_ahead: int = DEFAULT_DAYS_AHEAD,
    update_days_back: int = 3,
    now: Optional[datetime] = None,
) -> Dict:
    reports_dir = Path(reports_dir)
    now = now or utc_now()
    state = load_state(reports_dir, now)
    backlog = open_days(reports_dir, state, today)

    steps = [{'mode': '--scrape', 'date': _shift(today, days)} for days in range(days_ahead + 1)]
    updates = [
        day for day in (_shift(today, -days) for days in range(1, update_days_back + 1))
        if _report_matches(reports_dir, day) is not None
    ]
    steps += [{'mode': '--update', 'date': day} for day in updates]
    waiting = sorted(
        (day for day in backlog if day['date'] not in updates),
        key=lambda day: day['attempts'],
    )
    steps += [{'mode': '--backfill', 'date': day['date']} for day in waiting[:BACKFILLS_PER_RUN]]

    open_dates = {day['date'] for day in backlog}
    oldest = _shift(today, -LOOKBACK_DAYS)
    state['days'] = {
        day: saved for day, saved in state['days'].items()
        if day in open_dates or (saved.get('closed') and day >= oldest)
    }
    for day in open_dates:
        state['days'].setdefault(day, {})
    state['backlog'] = backlog
    state['checked_at'] = now.isoformat()
    save_state(reports_dir, state)
    return {'steps': steps, 'backlog': backlog, 'alerts': alerts(state, now)}


def main():
    parser = argparse.ArgumentParser(description='Refresh backlog and source state')
    parser.add_argument('command', choices=['plan', 'status'])
    parser.add_argument('--date', default=None, help='Day of the run (YYYY-MM-DD), today by default')
    parser.add_argument('--days-ahead', type=int, default=DEFAULT_DAYS_AHEAD)
    parser.add_argument('--update-days-back', type=int, default=3)
    args = parser.parse_args()
    today = date.fromisoformat(args.date).isoformat() if args.date else local_today()
    if not any((REPORTS_DIR / name).exists() for name in (STATE_FILENAME, BACKUP_FILENAME)):
        print(f'[INFO] No saved backlog. Only the last {LOOKBACK_DAYS} days are checked for gaps.', file=sys.stderr)
    plan = refresh_plan(REPORTS_DIR, today, args.days_ahead, args.update_days_back)

    if args.command == 'plan':
        start_run(REPORTS_DIR, today, plan['steps'])
        print(json.dumps(plan, ensure_ascii=True))
        return
    print(f"Open days: {len(plan['backlog'])}")
    for day in plan['backlog']:
        detail = 'no schedule' if day['kind'] == 'schedule' else f"{day['open_matches']} matches without a result"
        print(f"  {day['date']}: {detail}, attempts: {day['attempts']}")
    for alert in plan['alerts']:
        print(f'[REFRESH_ALERT] {alert}')


if __name__ == '__main__':
    main()
