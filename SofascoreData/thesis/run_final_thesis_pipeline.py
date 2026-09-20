"""Run the three final thesis experiments resumably, without report exports."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path


REPO = Path(__file__).resolve().parents[2]
SOFASCORE_DATA = REPO / "SofascoreData"
TRAIN = SOFASCORE_DATA / "train_models.py"
WALK_FORWARD = SOFASCORE_DATA / "run_walk_forward_backtest.py"

HISTORICAL_TARGETS = (
    "result,btts,over_2_5,over_1_5,corners_over_8_5,corners_over_10_5,"
    "total_goals,total_corners"
)
ALL_TARGETS = "all"


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {} if default is None else default


def write_json_atomic(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def update_status(path, **changes):
    status = read_json(path)
    status.update(changes)
    status["updated_at"] = utc_now()
    write_json_atomic(path, status)
    return status


def run_stage(name, command, *, root, status_path, completed, env):
    log_path = root / "logs" / f"{name}.log"
    if name in completed:
        return
    update_status(
        status_path,
        state="running",
        current_stage=name,
        current_command=command,
        current_log=str(log_path),
        child_pid=None,
        last_error=None,
    )
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8", buffering=1) as log:
        log.write(f"\n[{utc_now()}] START {name}\n")
        log.write("COMMAND: " + subprocess.list2cmdline(command) + "\n")
        process = subprocess.Popen(
            command,
            cwd=REPO,
            stdout=log,
            stderr=subprocess.STDOUT,
            env=env,
        )
        update_status(status_path, child_pid=process.pid)
        return_code = process.wait()
        log.write(f"[{utc_now()}] END {name} exit={return_code}\n")
    if return_code:
        update_status(
            status_path,
            state="failed",
            child_pid=None,
            failed_stage=name,
            last_error=f"stage {name} exited with code {return_code}",
        )
        raise SystemExit(return_code)
    completed.append(name)
    update_status(
        status_path,
        child_pid=None,
        completed_stages=completed,
        last_completed_stage=name,
        failed_stage=None,
    )


def arguments():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--optuna-trials", type=int, default=50)
    parser.add_argument("--historical-start", default="2021-01-01")
    parser.add_argument("--evaluation-start", default="2026-04-01")
    parser.add_argument("--paired-start", default="2026-04-27")
    parser.add_argument("--evaluation-end", default="2026-07-19")
    return parser.parse_args()


def main():
    args = arguments()
    data = args.data_dir.resolve()
    root = args.output_root.resolve()
    fixed = root / "experiment-1-historical-fixed-without-odds-all9"
    weekly = root / "experiment-2-historical-weekly-without-odds-all9"
    paired = root / "experiment-3-paired-odds-4plus12-all9"
    status_path = root / "pipeline-status.json"
    root.mkdir(parents=True, exist_ok=True)

    status = read_json(status_path)
    completed = list(status.get("completed_stages", []))
    update_status(
        status_path,
        schema_version=2,
        state="running",
        pipeline_pid=os.getpid(),
        output_root=str(root),
        data_dir=str(data),
        optuna_trials=args.optuna_trials,
        model_scope="all",
        classification_models=9,
        regression_models=4,
        experiments={
            "1_historical_fixed_without_odds": {
                "train": [args.historical_start, "2026-03-31"],
                "test": [args.evaluation_start, args.evaluation_end],
                "targets": HISTORICAL_TARGETS.split(","),
            },
            "2_historical_weekly_without_odds": {
                "train_start": args.historical_start,
                "folds": [args.evaluation_start, args.evaluation_end],
                "targets": HISTORICAL_TARGETS.split(","),
            },
            "3_paired_odds_4plus12": {
                "train_start": args.evaluation_start,
                "folds": [args.paired_start, args.evaluation_end],
                "targets": ALL_TARGETS,
                "variants": ["without_odds", "with_odds"],
            },
        },
        historical_card_targets_excluded=True,
        historical_card_exclusion_reason=(
            "No pre-2026-04-01 labels use pl_total_cards_1_2_3_v1; "
            "aggregate-card reconstruction failed the verified-freeze audit."
        ),
        completed_stages=completed,
        started_at=status.get("started_at") or utc_now(),
    )

    python = sys.executable
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["SOFASCORE_DATA_DIR"] = str(data)
    common_walk_forward = [
        "--data-dir", str(data),
        "--model-scope", "all",
        "--first-fold-optuna-trials", str(args.optuna_trials),
        "--optuna-seed", "42",
        "--minimum-holdout-rows", "1",
    ]

    stages = [
        (
            "01_training_audit",
            [python, "-B", str(TRAIN), "--data-dir", str(data), "--audit-only"],
        ),
        (
            "02_plan_historical_weekly",
            [
                python, "-B", str(WALK_FORWARD),
                *common_walk_forward,
                "--output-dir", str(weekly),
                "--data-start-date", args.historical_start,
                "--start-date", args.evaluation_start,
                "--end-date", args.evaluation_end,
                "--variant", "without_odds",
                "--targets", HISTORICAL_TARGETS,
                "--independent-samples",
                "--dry-run",
            ],
        ),
        (
            "03_plan_paired_odds",
            [
                python, "-B", str(WALK_FORWARD),
                *common_walk_forward,
                "--output-dir", str(paired),
                "--data-start-date", args.evaluation_start,
                "--start-date", args.paired_start,
                "--end-date", args.evaluation_end,
                "--variant", "both",
                "--targets", ALL_TARGETS,
                "--dry-run",
            ],
        ),
        (
            "04_experiment_1_historical_fixed",
            [
                python, "-B", str(TRAIN),
                "--data-dir", str(data),
                "--output-dir", str(fixed),
                "--data-start-date", args.historical_start,
                "--data-cutoff", args.evaluation_end,
                "--test-start-date", args.evaluation_start,
                "--variant", "without_odds",
                "--targets", HISTORICAL_TARGETS,
                "--model-scope", "all",
                "--optuna-trials", str(args.optuna_trials),
                "--optuna-seed", "42",
                "--skip-production-benchmark",
                "--save-models",
                "--export-holdout-predictions",
            ],
        ),
        (
            "05_experiment_2_historical_weekly",
            [
                python, "-B", str(WALK_FORWARD),
                *common_walk_forward,
                "--output-dir", str(weekly),
                "--data-start-date", args.historical_start,
                "--start-date", args.evaluation_start,
                "--end-date", args.evaluation_end,
                "--variant", "without_odds",
                "--targets", HISTORICAL_TARGETS,
                "--independent-samples",
            ],
        ),
        (
            "06_experiment_3_paired_odds",
            [
                python, "-B", str(WALK_FORWARD),
                *common_walk_forward,
                "--output-dir", str(paired),
                "--data-start-date", args.evaluation_start,
                "--start-date", args.paired_start,
                "--end-date", args.evaluation_end,
                "--variant", "both",
                "--targets", ALL_TARGETS,
            ],
        ),
    ]

    for name, command in stages:
        run_stage(
            name,
            command,
            root=root,
            status_path=status_path,
            completed=completed,
            env=env,
        )

    update_status(
        status_path,
        state="complete",
        current_stage=None,
        current_command=None,
        current_log=None,
        pipeline_pid=None,
        child_pid=None,
        completed_at=utc_now(),
        experiment_1=str(fixed),
        experiment_2=str(weekly),
        experiment_3=str(paired),
        reports_generated=False,
        figures_generated=False,
    )


if __name__ == "__main__":
    main()
