import json
import math
import os
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

from .utils import match_status


STAGES = ("before_lineups", "confirmed_lineups")
MARKETS = ("result", "btts", "total_goals")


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
