from datetime import date, datetime, timedelta
from typing import Optional, Union

import pandas as pd


DateValue = Union[str, date, datetime, pd.Timestamp]


def parse_iso_date(value: DateValue, field_name: str = "date") -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, pd.Timestamp):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return datetime.strptime(str(value), "%Y-%m-%d").date()
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must use YYYY-MM-DD format") from exc


def validate_training_window(
    data_cutoff: Optional[DateValue],
    test_start_date: Optional[DateValue],
) -> tuple[Optional[date], Optional[date]]:
    parsed_cutoff = (
        parse_iso_date(data_cutoff, "data cutoff")
        if data_cutoff is not None
        else None
    )
    parsed_test_start = (
        parse_iso_date(test_start_date, "test start date")
        if test_start_date is not None
        else None
    )
    if (
        parsed_cutoff is not None
        and parsed_test_start is not None
        and parsed_test_start > parsed_cutoff
    ):
        raise ValueError("test start date must not be later than data cutoff")
    return parsed_cutoff, parsed_test_start


def validate_data_start_date(
    data_start_date: Optional[DateValue],
    data_cutoff: Optional[DateValue],
    test_start_date: Optional[DateValue],
) -> Optional[date]:
    if data_start_date is None:
        return None
    parsed_start = parse_iso_date(data_start_date, "data start date")
    parsed_cutoff = (
        parse_iso_date(data_cutoff, "data cutoff")
        if data_cutoff is not None
        else None
    )
    parsed_test_start = (
        parse_iso_date(test_start_date, "test start date")
        if test_start_date is not None
        else None
    )
    if parsed_cutoff is not None and parsed_start > parsed_cutoff:
        raise ValueError("data start date must not be later than data cutoff")
    if parsed_test_start is not None and parsed_start >= parsed_test_start:
        raise ValueError("data start date must be earlier than test start date")
    return parsed_start


def filter_dataframe_to_date_range(
    dataframe: pd.DataFrame,
    data_start_date: Optional[DateValue] = None,
    data_cutoff: Optional[DateValue] = None,
    date_column: str = "date",
) -> tuple[pd.DataFrame, dict]:
    rows_before = len(dataframe)
    if data_start_date is None and data_cutoff is None:
        return dataframe.copy(), {
            "policy": "unbounded",
            "data_start_date": None,
            "data_cutoff": None,
            "rows_before": rows_before,
            "rows": rows_before,
            "rows_removed_before_start": 0,
            "rows_removed_after_cutoff": 0,
        }
    if date_column not in dataframe.columns:
        raise ValueError(f"date range requires '{date_column}' column")

    parsed_dates = pd.to_datetime(
        dataframe[date_column],
        format="mixed",
        errors="coerce",
        utc=True,
    )
    invalid = int(parsed_dates.isna().sum())
    if invalid:
        raise ValueError(f"date range requires valid dates; invalid rows: {invalid}")

    parsed_start = (
        parse_iso_date(data_start_date, "data start date")
        if data_start_date is not None
        else None
    )
    parsed_cutoff = (
        parse_iso_date(data_cutoff, "data cutoff")
        if data_cutoff is not None
        else None
    )
    mask = pd.Series(True, index=dataframe.index)
    rows_removed_before_start = 0
    rows_removed_after_cutoff = 0
    if parsed_start is not None:
        start_inclusive = pd.Timestamp(parsed_start, tz="UTC")
        before_start = parsed_dates < start_inclusive
        rows_removed_before_start = int(before_start.sum())
        mask &= ~before_start
    if parsed_cutoff is not None:
        cutoff_exclusive = pd.Timestamp(parsed_cutoff, tz="UTC") + timedelta(days=1)
        after_cutoff = parsed_dates >= cutoff_exclusive
        rows_removed_after_cutoff = int(after_cutoff.sum())
        mask &= ~after_cutoff

    filtered = dataframe.loc[mask].copy()
    if filtered.empty:
        raise ValueError("date range removed every row")
    retained_dates = parsed_dates.loc[filtered.index]
    return filtered, {
        "policy": "inclusive_date_range",
        "data_start_date": parsed_start.isoformat() if parsed_start else None,
        "data_cutoff": parsed_cutoff.isoformat() if parsed_cutoff else None,
        "rows_before": rows_before,
        "rows": len(filtered),
        "rows_removed_before_start": rows_removed_before_start,
        "rows_removed_after_cutoff": rows_removed_after_cutoff,
        "date_min": retained_dates.min().date().isoformat(),
        "date_max": retained_dates.max().date().isoformat(),
    }


def build_sequence_history_context(
    dataframe: pd.DataFrame,
    data_start_date: Optional[DateValue],
    history_start_date: Optional[DateValue] = None,
    date_column: str = "date",
) -> tuple[pd.DataFrame, dict]:
    """Return rows strictly before the supervised training window.

    These rows may be used to warm up sequence models, but they are not part of
    the labelled training sample.
    """
    empty = dataframe.iloc[0:0].copy()
    if data_start_date is None:
        return empty, {
            "policy": "disabled",
            "before_date": None,
            "history_start_date": None,
            "rows": 0,
            "date_min": None,
            "date_max": None,
        }
    if date_column not in dataframe.columns:
        raise ValueError(f"sequence history requires '{date_column}' column")

    parsed_dates = pd.to_datetime(
        dataframe[date_column],
        format="mixed",
        errors="coerce",
        utc=True,
    )
    invalid = int(parsed_dates.isna().sum())
    if invalid:
        raise ValueError(
            f"sequence history requires valid dates; invalid rows: {invalid}"
        )

    parsed_start = parse_iso_date(data_start_date, "data start date")
    start_inclusive = pd.Timestamp(parsed_start, tz="UTC")
    history_mask = parsed_dates < start_inclusive
    parsed_history_start = None
    if history_start_date is not None:
        parsed_history_start = parse_iso_date(
            history_start_date,
            "sequence history start date",
        )
        history_mask &= parsed_dates >= pd.Timestamp(parsed_history_start, tz="UTC")
    history = dataframe.loc[history_mask].copy()
    history_dates = parsed_dates.loc[history.index]
    return history, {
        "policy": "pre_window_sequence_context_only",
        "before_date": parsed_start.isoformat(),
        "history_start_date": (
            parsed_history_start.isoformat() if parsed_history_start else None
        ),
        "rows": int(len(history)),
        "date_min": (
            history_dates.min().date().isoformat() if not history.empty else None
        ),
        "date_max": (
            history_dates.max().date().isoformat() if not history.empty else None
        ),
    }


def filter_dataframe_to_cutoff(
    dataframe: pd.DataFrame,
    data_cutoff: Optional[DateValue],
    date_column: str = "date",
) -> tuple[pd.DataFrame, dict]:
    filtered, metadata = filter_dataframe_to_date_range(
        dataframe,
        data_cutoff=data_cutoff,
        date_column=date_column,
    )
    if data_cutoff is not None:
        metadata["policy"] = "inclusive_data_cutoff"
    return filtered, metadata
