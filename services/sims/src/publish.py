"""Publish the current workspace display snapshot to Replit App Storage."""

from __future__ import annotations

import argparse
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd

from src import config

OBJECT_NAME = "sunday-ledger/current.json"
SCHEMA_VERSION = 1
CENTRAL = ZoneInfo("America/Chicago")


def _json_value(value):
    if value is None:
        return None
    if isinstance(value, dict):
        return {str(key): _json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    if isinstance(value, (datetime, pd.Timestamp)):
        return value.isoformat()
    if hasattr(value, "item"):
        try:
            return _json_value(value.item())
        except (ValueError, TypeError):
            pass
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def _records(frame):
    if not isinstance(frame, pd.DataFrame) or frame.empty:
        return []
    return [_json_value(row) for row in frame.to_dict(orient="records")]


def _optional_csv(path: Path):
    if not path.exists():
        return pd.DataFrame()
    return pd.read_csv(path)


def _default_season_week():
    metadata_path = config.PROCESSED_DIR / "simulation_run.json"
    if metadata_path.exists():
        try:
            metadata = json.loads(metadata_path.read_text())
            if metadata.get("season") and metadata.get("week"):
                return int(metadata["season"]), int(metadata["week"])
        except (OSError, ValueError, TypeError):
            pass
    from src.control_panel import seasons, schedule

    years = seasons()
    if not years:
        raise ValueError("No cached season schedule is available to publish.")
    season = max(years)
    frame = schedule(season)
    unplayed = frame.loc[frame.home_score.isna() | frame.away_score.isna()]
    if unplayed.empty:
        week = int(pd.to_numeric(frame.week, errors="coerce").max())
    else:
        week = int(pd.to_numeric(unplayed.week, errors="coerce").min())
    return season, week


def build_snapshot(season: int | None = None, week: int | None = None):
    """Build a JSON-safe copy of the current display inputs; never writes local data."""
    from src import control_panel as cp
    from src.picks import read_picks

    if season is None or week is None:
        default_season, default_week = _default_season_week()
        season = default_season if season is None else int(season)
        week = default_week if week is None else int(week)
    season, week = int(season), int(week)

    week_data = cp.week_board(season, week)
    board = week_data.get("board", pd.DataFrame())
    if board.empty:
        raise ValueError(f"No games are available for {season} week {week}; nothing was published.")

    game_details = {}
    simulation_summaries = []
    player_rows = []
    availability_rows = []
    for game_id in board.game_id.astype(str):
        detail = cp.game_detail(season, week, game_id)
        clean_detail = {
            key: _records(detail.get(key))
            for key in ("summary", "players", "availability", "adjustments", "tendencies")
        }
        clean_detail["warnings"] = _json_value(detail.get("warnings", []))
        game_details[game_id] = clean_detail
        simulation_summaries.extend(clean_detail["summary"])
        player_rows.extend(clean_detail["players"])
        for row in clean_detail["availability"]:
            availability_rows.append({"game_id": game_id, **row})

    processed = config.PROCESSED_DIR
    projections = _optional_csv(processed / f"projections_week_{week}.csv")
    player_projections = _optional_csv(processed / f"player_projections_week_{week}.csv")
    if not player_projections.empty:
        player_rows = _records(player_projections)
    saved_simulation_summary = _optional_csv(processed / f"simulation_week_{week}_summary.csv")
    if not saved_simulation_summary.empty:
        simulation_summaries = _records(saved_simulation_summary)

    record = cp.official_record(season)
    diagnostics = cp.diagnostic()
    schedule = cp.slate(season, week)
    official_picks = [pick for pick in read_picks()
                      if int(pick.get("season", 0)) == season]
    holds = {
        str(row.game_id): [team.strip() for team in str(row.qb_review_holds or "").split(",")
                           if team.strip()]
        for row in board.itertuples(index=False)
    }
    odds_columns = [
        column for column in board.columns
        if column.startswith(("consensus_", "opening_", "current_", "best_"))
        or column in {"odds_pull_timestamp", "spread_pull_timestamp", "total_pull_timestamp"}
    ]
    odds_summary = board.reindex(columns=["game_id", "away_team", "home_team", *odds_columns])

    snapshot = {
        "schema_version": SCHEMA_VERSION,
        "published_at": datetime.now(CENTRAL).isoformat(),
        "season": season,
        "week": week,
        "schedule": _records(schedule),
        "week_board": {
            "board": _records(board),
            "assumptions": _records(week_data.get("assumptions")),
            "warnings": _json_value(week_data.get("warnings", [])),
            "qb_review_holds": int(week_data.get("qb_review_holds", 0) or 0),
        },
        "projections": _records(projections),
        "simulation_summaries": simulation_summaries,
        "player_projections": player_rows,
        "availability_report": availability_rows,
        "qb_assumptions": _records(week_data.get("assumptions")),
        "qb_review_holds_by_game": holds,
        "official_picks": _json_value(official_picks),
        "pick_record": {
            name: _records(frame) for name, frame in record.items()
        },
        "odds_snapshot_summary": _records(odds_summary),
        "diagnostics": {
            name: _records(frame) for name, frame in diagnostics.items()
        },
        "games": game_details,
    }
    return _json_value(snapshot)


def publish_current(season: int | None = None, week: int | None = None):
    """Upload the compact display snapshot to the app's default Object Storage bucket."""
    from replit.object_storage import Client

    snapshot = build_snapshot(season, week)
    serialized = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    Client().upload_from_text(OBJECT_NAME, serialized)
    return {
        "object": OBJECT_NAME,
        "season": snapshot["season"],
        "week": snapshot["week"],
        "published_at": snapshot["published_at"],
        "bytes": len(serialized.encode("utf-8")),
        "games": len(snapshot["week_board"]["board"]),
        "player_rows": len(snapshot["player_projections"]),
        "draws_included": False,
    }


def load_published_snapshot():
    """Load the latest published copy; this function never falls back to workspace files."""
    from replit.object_storage import Client

    serialized = Client().download_as_text(OBJECT_NAME)
    snapshot = json.loads(serialized)
    if snapshot.get("schema_version") != SCHEMA_VERSION:
        raise ValueError("The published snapshot format is unsupported. Publish a fresh copy.")
    return snapshot


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int)
    parser.add_argument("--week", type=int)
    args = parser.parse_args(argv)
    result = publish_current(args.season, args.week)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
