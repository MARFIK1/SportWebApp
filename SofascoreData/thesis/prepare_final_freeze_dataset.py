"""Build and validate a versioned thesis dataset from the final freeze overlay."""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import shutil
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

SOFASCORE_DATA_DIR = Path(__file__).resolve().parents[1]
if str(SOFASCORE_DATA_DIR) not in sys.path:
    sys.path.insert(0, str(SOFASCORE_DATA_DIR))

from sofascore.config import COMPETITIONS
from sofascore.dataset_audit import audit_feature_datasets
from sofascore.dataset_builder import DATASET_BUILDER_VERSION, deduplicate_matches


WINDOW_START = "2026-04-01"
WINDOW_END = "2026-07-19"
CARD_PROFILE = "pl_total_cards_1_2_3_v1"
MARKET_FIELDS = {
    "result": ("odds_home_win", "odds_draw", "odds_away_win"),
    "btts": ("odds_btts_yes", None, "odds_btts_no"),
    "over_1_5": ("odds_over_1_5", None, "odds_under_1_5"),
    "over_2_5": ("odds_over_2_5", None, "odds_under_2_5"),
    "corners_over_8_5": (
        "odds_corners_over_8_5", None, "odds_corners_under_8_5",
    ),
    "corners_over_10_5": (
        "odds_corners_over_10_5", None, "odds_corners_under_10_5",
    ),
    "cards_over_3_5": (
        "odds_cards_over_3_5", None, "odds_cards_under_3_5",
    ),
    "cards_over_4_5": (
        "odds_cards_over_4_5", None, "odds_cards_under_4_5",
    ),
}
PROBABILITY_FIELDS = {
    "over_1_5": "odds_over_1_5_prob",
    "over_2_5": "odds_over_2_5_prob",
    "corners_over_8_5": "odds_corners_over_8_5_prob",
    "corners_over_10_5": "odds_corners_over_10_5_prob",
    "cards_over_3_5": "odds_cards_over_3_5_prob",
    "cards_over_4_5": "odds_cards_over_4_5_prob",
}
REQUIRED_PREMATCH_FIELDS = (
    "home_form_matches",
    "away_form_matches",
    "home_elo",
    "away_elo",
    "home_rest_days",
    "away_rest_days",
)


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json_atomic(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_csv(path):
    with Path(path).open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def number(value, *, integer=False):
    parsed = float(value)
    return int(parsed) if integer else parsed


def source_files(data_dir):
    for path in Path(data_dir).rglob("raw/*.json"):
        name = path.name.lower()
        if name == "all_seasons.json" or "upcoming" in name:
            continue
        yield path


def load_verified_freeze_rows(recovery_root, labels):
    """Load the browser-verified raw record referenced by each freeze label."""
    rows_by_path = {}
    verified = {}
    for event_id, label in labels.items():
        relative = str(label.get("raw_path") or "").strip()
        if not relative:
            continue
        path = (Path(recovery_root) / relative).resolve()
        if path not in rows_by_path:
            payload = read_json(path)
            rows_by_path[path] = {
                str(row.get("event_id") or ""): row
                for row in payload.get("matches", [])
            }
        row = rows_by_path[path].get(event_id)
        if row is not None:
            verified[event_id] = dict(row)
    return verified, sorted(str(path) for path in rows_by_path)


def synchronize_freeze_raw_records(data_dir, labels, verified_rows):
    """Replace every freeze duplicate with one canonical, verified raw record."""
    payloads = {}
    occurrences = defaultdict(list)
    for path in source_files(data_dir):
        payload = read_json(path)
        payloads[path] = payload
        for index, row in enumerate(payload.get("matches", [])):
            event_id = str(row.get("event_id") or "")
            if event_id in labels:
                occurrences[event_id].append((path, index, row))

    missing = sorted(set(labels) - set(occurrences))
    if missing:
        raise ValueError(
            f"raw source is missing {len(missing)} freeze events: {missing[:10]}"
        )

    changed_paths = set()
    verified_used = 0
    reconciled_duplicates = 0
    for event_id, label in labels.items():
        candidates = [row for _, _, row in occurrences[event_id]]
        canonical = verified_rows.get(event_id)
        if canonical is not None:
            canonical = dict(canonical)
            verified_used += 1
        else:
            canonical = dict(deduplicate_matches(candidates)[0][0])

        canonical.update({
            "event_id": number(event_id, integer=True),
            "status": "finished",
            "date": label["date"],
            "home_team": label["home_team"],
            "away_team": label["away_team"],
            "home_score": number(label["home_score"], integer=True),
            "away_score": number(label["away_score"], integer=True),
        })
        canonical.setdefault("season", str(label["date"])[:4])
        if canonical.get("home_team_id") in (None, ""):
            raise ValueError(f"verified home team id missing for {event_id}")
        if canonical.get("away_team_id") in (None, ""):
            raise ValueError(f"verified away team id missing for {event_id}")

        if len(occurrences[event_id]) > 1:
            reconciled_duplicates += len(occurrences[event_id]) - 1
        for path, index, current in occurrences[event_id]:
            prepared = dict(canonical)
            prepared.setdefault("season", current.get("season"))
            if current != prepared:
                payloads[path]["matches"][index] = prepared
                changed_paths.add(path)

    for path in sorted(changed_paths):
        write_json_atomic(path, payloads[path])

    return {
        "verified_rows_used": verified_used,
        "verified_source_files": len({
            str(label.get("raw_path") or "")
            for label in labels.values()
            if label.get("raw_path")
        }),
        "raw_files_changed": len(changed_paths),
        "duplicate_occurrences_reconciled": reconciled_duplicates,
    }


def prepare_source(args):
    output = args.output_data.resolve()
    marker = output / "final_freeze_source.json"
    if marker.exists():
        print(json.dumps(read_json(marker), ensure_ascii=False))
        return

    def ignore(_directory, names):
        return {name for name in names if name in {"models", "features", "__pycache__"}}

    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(
        args.source_data.resolve(),
        output,
        dirs_exist_ok=True,
        ignore=ignore,
    )

    playoff_payload = read_json(args.playoffs)
    playoff_rows = playoff_payload.get("matches", [])
    target = output / "league" / "spain" / "la_liga_2" / "raw" / "la_liga_2_25_26.json"
    payload = read_json(target)
    by_id = {str(row.get("event_id")): row for row in payload.get("matches", [])}
    for row in playoff_rows:
        prepared = dict(row)
        prepared.setdefault("season", "25_26")
        by_id[str(prepared["event_id"])] = prepared
    payload["matches"] = sorted(
        by_id.values(),
        key=lambda row: (str(row.get("date") or ""), str(row.get("event_id") or "")),
    )
    write_json_atomic(target, payload)

    cohort = {row["event_id"]: row for row in read_csv(args.freeze_dir / "cohort.csv")}
    labels = {row["event_id"]: row for row in read_csv(args.freeze_dir / "labels.csv")}
    if set(cohort) != set(labels):
        raise ValueError(
            f"freeze cohort/label mismatch: cohort={len(cohort)}, labels={len(labels)}"
        )
    verified_rows, verified_paths = load_verified_freeze_rows(
        args.freeze_dir.parent,
        labels,
    )
    raw_sync = synchronize_freeze_raw_records(output, labels, verified_rows)

    found = defaultdict(list)
    for path in source_files(output):
        for row in read_json(path).get("matches", []):
            event_id = str(row.get("event_id") or "")
            if event_id in cohort:
                found[event_id].append(str(path.relative_to(output)))
    missing = sorted(set(cohort) - set(found))
    if missing:
        raise ValueError(f"raw source is missing {len(missing)} freeze events: {missing[:10]}")

    result = {
        "prepared_at": utc_now(),
        "source_data": str(args.source_data.resolve()),
        "output_data": str(output),
        "cohort_rows": len(cohort),
        "cohort_rows_found": len(found),
        "playoff_rows_added": len(playoff_rows),
        "playoff_source_sha256": sha256(args.playoffs),
        "freeze_cohort_sha256": sha256(args.freeze_dir / "cohort.csv"),
        "freeze_labels_sha256": sha256(args.freeze_dir / "labels.csv"),
        "verified_paths_read": verified_paths,
        "raw_sync": raw_sync,
    }
    write_json_atomic(marker, result)
    print(json.dumps(result, ensure_ascii=False))


def load_freeze(args):
    labels = {row["event_id"]: row for row in read_csv(args.freeze_dir / "labels.csv")}
    odds = defaultdict(dict)
    for row in read_csv(args.freeze_dir / "odds-selected.csv"):
        odds[row["event_id"]][row["market"]] = row
    splits = {}
    with args.progress.open(encoding="utf-8-sig") as handle:
        for line in handle:
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("total_cards_1_2_3") is not None:
                splits[str(row["event_id"])] = {
                    "home": int(row["home_cards"]),
                    "away": int(row["away_cards"]),
                }
    return labels, odds, splits


def apply_labels(sample, label):
    home_score = number(label["home_score"], integer=True)
    away_score = number(label["away_score"], integer=True)
    total_corners = number(label["total_corners"], integer=True)
    total_cards = number(label["total_cards_1_2_3"], integer=True)
    sample.update({
        "home_score": home_score,
        "away_score": away_score,
        "label_home_goals": home_score,
        "label_away_goals": away_score,
        "label_total_goals": home_score + away_score,
        "label_result": "H" if home_score > away_score else "A" if home_score < away_score else "D",
        "label_result_int": 0 if home_score > away_score else 2 if home_score < away_score else 1,
        "label_btts": int(home_score > 0 and away_score > 0),
        "label_over_1_5": int(home_score + away_score > 1),
        "label_over_2_5": int(home_score + away_score > 2),
        "label_total_corners": total_corners,
        "label_corners_over_8_5": int(total_corners > 8),
        "label_corners_over_10_5": int(total_corners > 10),
        "card_settlement_profile": CARD_PROFILE,
        "label_total_cards": total_cards,
        "label_cards_over_3_5": int(total_cards > 3),
        "label_cards_over_4_5": int(total_cards > 4),
    })


def apply_odds(sample, markets):
    for market, fields in MARKET_FIELDS.items():
        row = markets[market]
        home = number(row["odds_home"])
        away = number(row["odds_away"])
        sample[fields[0]] = home
        sample[fields[2]] = away
        if fields[1]:
            sample[fields[1]] = number(row["odds_draw"])
        probability = PROBABILITY_FIELDS.get(market)
        if probability:
            sample[probability] = round(1 / home, 4)

    sample["odds_home_prob"] = round(1 / sample["odds_home_win"], 4)
    sample["odds_draw_prob"] = round(1 / sample["odds_draw"], 4)
    sample["odds_away_prob"] = round(1 / sample["odds_away_win"], 4)
    sample["odds_overround"] = round(
        sample["odds_home_prob"] + sample["odds_draw_prob"] + sample["odds_away_prob"],
        4,
    )
    sample["odds_btts_prob"] = round(1 / sample["odds_btts_yes"], 4)


def apply_exact_card_form(samples, splits):
    histories = defaultdict(list)
    by_date = defaultdict(list)
    for sample in samples:
        if str(sample.get("event_id")) in splits:
            by_date[str(sample.get("date") or "")[:10]].append(sample)

    for match_date in sorted(by_date):
        current = by_date[match_date]
        for sample in current:
            for side in ("home", "away"):
                team = sample.get(f"{side}_team")
                recent = histories[team][-8:]
                total = sum(recent)
                sample[f"{side}_card_form_total"] = total
                sample[f"{side}_card_form_avg"] = round(total / len(recent), 2) if recent else 0
                sample[f"{side}_card_form_matches"] = len(recent)
            sample["card_form_avg_total"] = (
                sample["home_card_form_avg"] + sample["away_card_form_avg"]
            )
        for sample in current:
            split = splits[str(sample["event_id"])]
            histories[sample["home_team"]].append(split["home"])
            histories[sample["away_team"]].append(split["away"])


def overlay_features(args):
    labels, odds, splits = load_freeze(args)
    if set(labels) != set(odds) or set(labels) != set(splits):
        raise ValueError(
            f"freeze key mismatch: labels={len(labels)}, odds={len(odds)}, splits={len(splits)}"
        )
    for event_id, markets in odds.items():
        if set(markets) != set(MARKET_FIELDS):
            raise ValueError(f"event {event_id} has markets {sorted(markets)}")

    combined_paths = sorted(args.output_data.rglob("features_all_seasons.json"))
    found = defaultdict(list)
    for path in combined_paths:
        payload = read_json(path)
        for sample in payload.get("samples", []):
            event_id = str(sample.get("event_id") or "")
            if event_id in labels:
                found[event_id].append(str(path))
    duplicates = {key: value for key, value in found.items() if len(value) != 1}
    missing = sorted(set(labels) - set(found))
    if missing or duplicates:
        raise ValueError(f"feature identity failure: missing={missing[:10]}, duplicates={list(duplicates)[:10]}")

    source_hashes = {
        "cohort": sha256(args.freeze_dir / "cohort.csv"),
        "labels": sha256(args.freeze_dir / "labels.csv"),
        "odds": sha256(args.freeze_dir / "odds-selected.csv"),
        "progress": sha256(args.progress),
    }
    files_changed = 0
    rows_changed = 0
    for path in sorted(args.output_data.rglob("features_*.json")):
        payload = read_json(path)
        samples = payload.get("samples")
        if not isinstance(samples, list):
            continue
        changed = 0
        for sample in samples:
            event_id = str(sample.get("event_id") or "")
            if event_id not in labels:
                continue
            apply_labels(sample, labels[event_id])
            apply_odds(sample, odds[event_id])
            changed += 1
        if not changed:
            continue
        apply_exact_card_form(samples, splits)
        payload.setdefault("metadata", {})["final_freeze_overlay"] = {
            "applied_at": utc_now(),
            "window": [WINDOW_START, WINDOW_END],
            "rows": changed,
            "card_profile": CARD_PROFILE,
            "source_hashes": source_hashes,
        }
        write_json_atomic(path, payload)
        files_changed += 1
        rows_changed += changed

    result = {
        "overlaid_at": utc_now(),
        "files_changed": files_changed,
        "rows_changed_across_combined_and_season_files": rows_changed,
        "combined_datasets": len(combined_paths),
        "freeze_rows": len(labels),
        "source_hashes": source_hashes,
    }
    write_json_atomic(args.output_data / "final_freeze_overlay.json", result)
    print(json.dumps(result, ensure_ascii=False))


def prune_empty_raw_competitions(data_dir):
    root = Path(data_dir).resolve()
    removed = []
    season_pattern = re.compile(r"_(?:\d{2}_\d{2}|\d{4})\.json$")
    for raw_dir in sorted(root.rglob("raw")):
        if not raw_dir.is_dir():
            continue
        usable_raw = any(
            path.is_file()
            and path.name != "all_seasons.json"
            and "upcoming" not in path.name.lower()
            and season_pattern.search(path.name)
            for path in raw_dir.rglob("*.json")
        )
        if usable_raw:
            continue
        competition_dir = raw_dir.parent.resolve()
        competition_dir.relative_to(root)
        combined = competition_dir / "features" / "features_all_seasons.json"
        if combined.exists():
            continue
        removed.append(str(competition_dir.relative_to(root)))
        shutil.rmtree(competition_dir)
    return removed


def prune_window_outside_cohort(data_dir, cohort_ids):
    removed = []
    for path in sorted(Path(data_dir).rglob("features_*.json")):
        payload = read_json(path)
        samples = payload.get("samples")
        if not isinstance(samples, list):
            continue
        kept = []
        removed_ids = []
        for sample in samples:
            date = str(sample.get("date") or "")[:10]
            event_id = str(sample.get("event_id") or "")
            if WINDOW_START <= date <= WINDOW_END and event_id not in cohort_ids:
                removed_ids.append(event_id)
            else:
                kept.append(sample)
        if not removed_ids:
            continue
        payload["samples"] = kept
        metadata = payload.setdefault("metadata", {})
        metadata["total_samples"] = len(kept)
        metadata["finished_samples"] = sum(
            sample.get("label_result_int") is not None or sample.get("status") == "finished"
            for sample in kept
        )
        metadata["upcoming_samples"] = len(kept) - metadata["finished_samples"]
        metadata["final_freeze_cohort_filter"] = {
            "applied_at": utc_now(),
            "window": [WINDOW_START, WINDOW_END],
            "removed_event_ids": removed_ids,
        }
        write_json_atomic(path, payload)
        removed.append({"path": str(path), "event_ids": removed_ids})
    return removed


def validate(args):
    labels, odds, splits = load_freeze(args)
    cohort = {
        row["event_id"]: row
        for row in read_csv(args.freeze_dir / "cohort.csv")
    }
    if set(cohort) != set(labels):
        raise ValueError(
            f"freeze cohort/label mismatch: cohort={len(cohort)}, labels={len(labels)}"
        )
    pruned_empty_competitions = prune_empty_raw_competitions(args.output_data)
    pruned_window_rows = prune_window_outside_cohort(args.output_data, set(labels))
    audit = audit_feature_datasets(
        args.output_data,
        DATASET_BUILDER_VERSION,
        ["league", "cups", "european", "international"],
        COMPETITIONS,
    )
    if not audit["valid"]:
        raise ValueError(f"dataset audit failed: {audit['issues'][:5]}")

    rows = {}
    duplicates = []
    for path in sorted(args.output_data.rglob("features_all_seasons.json")):
        for sample in read_json(path).get("samples", []):
            date = str(sample.get("date") or "")[:10]
            if not (WINDOW_START <= date <= WINDOW_END):
                continue
            event_id = str(sample.get("event_id") or "")
            if event_id in rows:
                duplicates.append(event_id)
            rows[event_id] = sample
    if duplicates or set(rows) != set(labels):
        raise ValueError(
            f"window identity mismatch: rows={len(rows)}, labels={len(labels)}, "
            f"duplicates={len(duplicates)}, missing={len(set(labels) - set(rows))}, "
            f"extra={len(set(rows) - set(labels))}"
        )

    target_columns = (
        "label_result_int", "label_btts", "label_over_1_5", "label_over_2_5",
        "label_corners_over_8_5", "label_corners_over_10_5",
        "label_cards_over_3_5", "label_cards_over_4_5",
        "label_total_goals", "label_total_corners", "label_total_cards",
    )
    target_counts = {column: 0 for column in target_columns}
    for event_id, sample in rows.items():
        label = labels[event_id]
        identity = cohort[event_id]
        if sample.get("status") != "finished":
            raise ValueError(
                f"non-finished freeze feature row for {event_id}: {sample.get('status')}"
            )
        actual_identity = (sample.get("home_team"), sample.get("away_team"))
        expected_identity = (identity["home_team"], identity["away_team"])
        if actual_identity != expected_identity:
            raise ValueError(
                f"team identity mismatch for {event_id}: "
                f"{actual_identity} != {expected_identity}"
            )
        if sample.get("home_team_id") in (None, "") or sample.get("away_team_id") in (None, ""):
            raise ValueError(f"team id missing for {event_id}")
        missing_features = [
            field
            for field in REQUIRED_PREMATCH_FIELDS
            if sample.get(field) is None
        ]
        if missing_features:
            raise ValueError(
                f"pre-match feature payload incomplete for {event_id}: {missing_features}"
            )
        if sample.get("card_settlement_profile") != CARD_PROFILE:
            raise ValueError(f"card profile mismatch for {event_id}")
        expected_cards = int(float(label["total_cards_1_2_3"]))
        if sample.get("label_total_cards") != expected_cards:
            raise ValueError(f"card label mismatch for {event_id}")
        if sample.get("label_total_corners") != int(float(label["total_corners"])):
            raise ValueError(f"corner label mismatch for {event_id}")
        if sample.get("label_total_goals") != int(float(label["total_goals"])):
            raise ValueError(f"goal label mismatch for {event_id}")
        for column in target_columns:
            target_counts[column] += sample.get(column) is not None
        for market, fields in MARKET_FIELDS.items():
            selected = odds[event_id][market]
            expected = [float(selected["odds_home"]), float(selected["odds_away"])]
            actual = [sample.get(fields[0]), sample.get(fields[2])]
            if fields[1]:
                expected.insert(1, float(selected["odds_draw"]))
                actual.insert(1, sample.get(fields[1]))
            if expected != actual or not all(value > 1 for value in actual):
                raise ValueError(f"odds mismatch for {event_id} {market}: {actual} != {expected}")

    if any(count != len(labels) for count in target_counts.values()):
        raise ValueError(f"incomplete targets: {target_counts}")

    combined = sorted(args.output_data.rglob("features_all_seasons.json"))
    report = {
        "status": "passed",
        "validated_at": utc_now(),
        "window": [WINDOW_START, WINDOW_END],
        "cohort_rows": len(rows),
        "cohort_complete": True,
        "calendar_completeness_outside_declared_cohort_not_claimed": True,
        "targets": target_counts,
        "odds_markets": {market: len(rows) for market in MARKET_FIELDS},
        "card_profile": CARD_PROFILE,
        "feature_identity_complete": True,
        "required_pre_match_fields": list(REQUIRED_PREMATCH_FIELDS),
        "dataset_audit": {
            "valid": audit["valid"],
            "datasets": audit["dataset_count"],
            "samples": audit["total_samples"],
            "builder_version": audit["expected_builder_version"],
        },
        "pruned_empty_source_competitions": pruned_empty_competitions,
        "pruned_window_rows_outside_cohort": pruned_window_rows,
        "source_hashes": {
            "cohort": sha256(args.freeze_dir / "cohort.csv"),
            "labels": sha256(args.freeze_dir / "labels.csv"),
            "odds": sha256(args.freeze_dir / "odds-selected.csv"),
            "progress": sha256(args.progress),
        },
        "dataset_hashes": {str(path): sha256(path) for path in combined},
        "training_ready": True,
    }
    write_json_atomic(args.report, report)
    print(json.dumps(report, ensure_ascii=False))


def parser():
    result = argparse.ArgumentParser()
    result.add_argument("action", choices=("prepare", "overlay", "validate"))
    result.add_argument("--source-data", type=Path, required=True)
    result.add_argument("--freeze-dir", type=Path, required=True)
    result.add_argument("--progress", type=Path, required=True)
    result.add_argument("--playoffs", type=Path, required=True)
    result.add_argument("--output-data", type=Path, required=True)
    result.add_argument("--report", type=Path, required=True)
    return result


def main():
    args = parser().parse_args()
    if args.action == "prepare":
        prepare_source(args)
    elif args.action == "overlay":
        overlay_features(args)
    else:
        validate(args)


if __name__ == "__main__":
    main()
