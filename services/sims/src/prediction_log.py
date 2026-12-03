"""Append-only forecast fields, with separate mutable grading fields and a lock."""

import csv
import fcntl
import os
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

import pandas as pd

from src import config
from src.model_version import model_version

LEGACY_FORECAST_FIELDS = (
    "run_id", "run_timestamp", "season", "week", "game_id", "matchup",
    "home_qb_id", "home_qb_name", "home_qb_source",
    "away_qb_id", "away_qb_name", "away_qb_source",
    "model_margin", "model_total", "market_spread", "market_total",
    "kickoff_utc", "prospective",
)
LEGACY_GRADE_FIELDS = (
    "graded_at", "actual_home_score", "actual_away_score", "actual_margin",
    "actual_total", "final_spread_line", "final_total_line",
    "ats_result", "ou_result", "spread_clv", "total_clv",
)
FORECAST_FIELDS = LEGACY_FORECAST_FIELDS + (
    "consensus_spread", "consensus_total", "odds_pull_timestamp",
    "spread_pull_timestamp", "total_pull_timestamp", "market_source",
    "opening_spread", "opening_total", "model_version", "margin_std", "total_std",
)
GRADE_FIELDS = LEGACY_GRADE_FIELDS + (
    "final_spread_source", "final_total_source",
    "final_spread_pull_timestamp", "final_total_pull_timestamp",
)
LOG_FIELDS = FORECAST_FIELDS + GRADE_FIELDS
LEGACY_LOG_FIELDS = LEGACY_FORECAST_FIELDS + LEGACY_GRADE_FIELDS


@contextmanager
def log_lock(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def kickoff_time(game) -> datetime | None:
    if pd.isna(game.gameday) or pd.isna(game.gametime):
        return None
    local = datetime.fromisoformat(f"{game.gameday}T{game.gametime}")
    return local.replace(tzinfo=ZoneInfo("America/New_York")).astimezone(timezone.utc)


def read_log_rows(path):
    """Additive schema migration; values of every original field stay verbatim."""
    with path.open(newline="") as stream:
        reader = csv.DictReader(stream)
        header = tuple(reader.fieldnames or ())
        if header not in (LOG_FIELDS, LEGACY_LOG_FIELDS):
            raise ValueError("Prediction log schema mismatch; existing rows were not modified.")
        rows = list(reader)
    legacy = header == LEGACY_LOG_FIELDS
    if legacy:
        backup = path.with_name(path.stem + ".phase3.csv")
        if not backup.exists():
            backup.write_bytes(path.read_bytes())
        for row in rows:
            for key in LOG_FIELDS:
                row.setdefault(key, "")
            row["market_source"] = "nflverse (legacy)"
    return rows, legacy


def write_log_rows(path, rows):
    temporary = path.with_suffix(".csv.tmp")
    with temporary.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=LOG_FIELDS)
        writer.writeheader()
        writer.writerows(rows)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)


def append_predictions(projections: pd.DataFrame, games: pd.DataFrame, *, path=None, timestamp=None) -> int:
    if projections.empty:
        return 0
    path = path or config.PREDICTIONS_LOG_PATH
    timestamp = timestamp or datetime.now(timezone.utc)
    if timestamp.tzinfo is None:
        raise ValueError("Prediction timestamp must be timezone-aware.")
    lookup = {row.game_id: row for row in games.itertuples(index=False)}
    run_id = str(uuid4())
    records = []
    for projection in projections.itertuples(index=False):
        game = lookup[projection.game_id]
        kickoff = kickoff_time(game)
        has_consensus = hasattr(projection, "consensus_spread")
        spread = projection.consensus_spread if has_consensus else projection.vegas_spread
        total = projection.consensus_total if has_consensus else projection.vegas_total
        records.append({
            "run_id": run_id, "run_timestamp": timestamp.isoformat(),
            "season": int(game.season), "week": int(game.week), "game_id": game.game_id,
            "matchup": projection.matchup,
            "home_qb_id": projection.home_starter_qb_id, "home_qb_name": projection.home_starter_qb_name,
            "home_qb_source": projection.home_qb_source,
            "away_qb_id": projection.away_starter_qb_id, "away_qb_name": projection.away_starter_qb_name,
            "away_qb_source": projection.away_qb_source,
            "model_margin": projection.projected_margin, "model_total": projection.projected_total,
            "market_spread": spread if pd.notna(spread) else "",
            "market_total": total if pd.notna(total) else "",
            "kickoff_utc": kickoff.isoformat() if kickoff else "",
            "prospective": bool(kickoff and timestamp < kickoff),
            "market_source": "odds_consensus" if has_consensus else "nflverse",
            **{key: getattr(projection, key, "") for key in (
                "consensus_spread", "consensus_total", "odds_pull_timestamp",
                "spread_pull_timestamp", "total_pull_timestamp",
                "opening_spread", "opening_total", "margin_std", "total_std",
            )},
            "model_version": model_version(),
        })
        records[-1] = {key: "" if pd.isna(value) else value for key, value in records[-1].items()}
    with log_lock(path):
        header_needed = not path.exists() or path.stat().st_size == 0
        if not header_needed:
            old, legacy = read_log_rows(path)
            if legacy:
                write_log_rows(path, old + [{key: row.get(key, "") for key in LOG_FIELDS} for row in records])
                return len(records)
        with path.open("a", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=LOG_FIELDS)
            if header_needed:
                writer.writeheader()
            writer.writerows(records)
            stream.flush()
            os.fsync(stream.fileno())
    return len(records)
