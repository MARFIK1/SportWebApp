import json
import math
import os
import re
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

from .utils import is_finished_match, match_status, score_without_shootout


STAGES = ("before_lineups", "confirmed_lineups")
MARKETS = ("result", "btts", "total_goals")

# The same rules are in app/match/[id]/prematchSummary.ts, app/util/predictions/matchResult.ts and
# scripts/lib/prematch-accuracy.cjs.
# tests/fixtures/prematch_accuracy_cases.json checks all three.
_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3}|\.\d{6})?(?:Z|[+-]\d{2}:\d{2})")
_SCORE = re.compile(r"\s*(\d+)\s*[-:]\s*(\d+)\s*")


def _event_key(value):
    key = str(value)
    return key if key.isascii() and key.isdigit() and not key.startswith("0") else None


def _timestamp(value):
    try:
        value = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return value if math.isfinite(value) and 0 < value < 253402300799 else None


def _utc(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat().replace("+00:00", "Z")


def _instant(value):
    if not isinstance(value, str) or not _INSTANT.fullmatch(value):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _record_issue(record, start_timestamp):
    if not record.get("markets") or record.get("variant") != "without_odds":
        return "unverified_record"
    recorded = _instant(record.get("recorded_at"))
    generated = _instant(record["generated_at"]) if record.get("generated_at") else recorded
    kickoffs = [_instant(record["kickoff_at"])] if record.get("kickoff_at") else []
    if start_timestamp not in (None, ""):
        kickoffs.append(_timestamp(start_timestamp))
    if recorded is None or generated is None or not kickoffs or None in kickoffs or generated > recorded:
        return "unverified_record"
    return None if recorded < min(kickoffs) else "late_record"


def _score_pair(value):
    match = _SCORE.fullmatch(value) if isinstance(value, str) else None
    return (int(match[1]), int(match[2])) if match else None


def _score_after_90(match, score):
    penalties = _score_pair(match.get("actual_penalty_score"))
    if penalties:
        score = score_without_shootout(score, penalties)
    extra_time_fields = [match.get(key) for key in ("actual_extra_time_score", "home_score_et", "away_score_et")]
    extra_time = _score_pair(extra_time_fields[0]) or _score_pair("{}-{}".format(*extra_time_fields[1:]))
    normal_time = _score_pair(match.get("actual_normal_time_score"))
    if normal_time:
        later_goals = (score[0] - normal_time[0], score[1] - normal_time[1])
        return normal_time if min(later_goals) >= 0 and extra_time in (None, later_goals) else None
    if extra_time:
        score = (score[0] - extra_time[0], score[1] - extra_time[1])
        return score if min(score) >= 0 else None
    if any(value not in (None, "") for value in extra_time_fields):
        return None
    if match.get("decided_by_penalties") or (penalties and penalties[0] != penalties[1]):
        return None
    return score


def settle_prematch_result(match):
    """Settle the 1X2 picks saved before kickoff.

    Returns ({model or 'consensus': 'correct' | 'incorrect'}, reason why the consensus was not counted).
    """
    score = _score_pair(match.get("actual_score"))
    if not is_finished_match(match) or score is None:
        return {}, None
    history = match.get("prematch_forecasts") or {}
    records = [history[stage] for stage in STAGES if history.get(stage)]
    if not records:
        return {}, "no_record"
    issues = [_record_issue(record, match.get("start_timestamp")) for record in records]
    valid = [record for record, issue in zip(records, issues) if issue is None]
    if not valid:
        return {}, "late_record" if "late_record" in issues else "unverified_record"
    latest = sorted(valid, key=lambda record: _instant(record["recorded_at"]))[-1]
    market = latest["markets"].get("result") or {}
    picks = {**(market.get("models") or {}), "consensus": market.get("prediction")}
    reason = None if picks["consensus"] else "no_pick"
    score = _score_after_90(match, score)
    if score is None:
        return {}, reason or "no_score_90"
    actual = "HOME" if score[0] > score[1] else "AWAY" if score[1] > score[0] else "DRAW"
    return {name: "correct" if pick == actual else "incorrect" for name, pick in picks.items() if pick}, reason


def _market(variant, target):
    bundle = (variant.get("predictions") if target == "result" else
              (variant.get("market_predictions") or {}).get(target)) or {}
    consensus = bundle.get("consensus") or {}
    if consensus.get("prediction") is None and not consensus.get("avg_probabilities"):
        return None
    contract = ((variant.get("model_artifacts_by_target") or {}).get(target)
                or variant.get("artifact") or {})
    return {
        "prediction": consensus.get("prediction"),
        "probabilities_pct": consensus.get("avg_probabilities") or None,
        "artifact_id": contract.get("artifact_id"),
        "release_id": contract.get("release_id"),
        "model_context": (variant.get("model_context_by_target") or {}).get(target),
        "models": {
            name: model["prediction"] for name, model in bundle.items()
            if name != "consensus" and not model.get("abstained") and model.get("prediction") is not None
        },
    }


def _record(root, result, entry):
    match = result["match"]
    if match_status(match) != "upcoming" or match_status(entry) != "upcoming":
        return
    if match.get("result") or entry.get("actual_result"):
        return
    generated = _timestamp(result.get("forecast_generated_timestamp"))
    kickoff = _timestamp(match.get("start_timestamp"))
    recorded = time.time()
    if generated is None or kickoff is None or not generated <= recorded < kickoff:
        return
    variant = (result.get("prediction_variants") or {}).get("without_odds")
    if not variant:
        return
    confirmed = result.get("confirmed_lineups_available")
    if not isinstance(confirmed, bool):
        return
    stage = "confirmed_lineups" if confirmed else "before_lineups"
    directory = root / _event_key(match["event_id"])
    path = directory / f"{stage}.json"
    if path.exists() or (stage == STAGES[0] and (directory / f"{STAGES[1]}.json").exists()):
        return
    record = {
        "schema_version": 1,
        "event_id": match["event_id"],
        "stage": stage,
        "variant": "without_odds",
        "generated_at": _utc(generated),
        "recorded_at": _utc(recorded),
        "kickoff_at": _utc(kickoff),
        "markets": {target: _market(variant, target) for target in MARKETS},
    }
    if not any(record["markets"].values()):
        return
    directory.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=directory, mode="w", encoding="utf-8", delete=False)
    tmp_path = Path(tmp.name)
    try:
        with tmp as output:
            json.dump(record, output, ensure_ascii=False, allow_nan=False)
            output.flush()
            os.fsync(output.fileno())
        if time.time() < kickoff:
            try:
                os.link(tmp_path, path)
            except FileExistsError:
                pass
    finally:
        tmp_path.unlink(missing_ok=True)


def sync_forecast_history(report, reports_dir, fresh_results=()):
    root = reports_dir / ".forecast-history"
    entries = {key: entry for entry in report["matches"]
               if (key := _event_key(entry.get("event_id"))) is not None}
    for result in fresh_results:
        key = _event_key(result["match"].get("event_id"))
        if key in entries:
            _record(root, result, entries[key])
    for key, entry in entries.items():
        directory = root / key
        if not directory.is_dir():
            continue
        for stage in STAGES:
            path = directory / f"{stage}.json"
            if path.is_file():
                entry.setdefault("prematch_forecasts", {})[stage] = json.loads(
                    path.read_text(encoding="utf-8")
                )
