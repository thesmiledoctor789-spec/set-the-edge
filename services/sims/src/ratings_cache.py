"""Incremental, parameter-checked weekly ratings cache; no full PBP in memory."""

import hashlib
import json
from contextlib import contextmanager
from pathlib import Path

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError, load_dataset, load_pbp_for_ratings
from src.ratings import get_ratings


def load_schedules(end_season: int = config.CURRENT_SEASON) -> pd.DataFrame:
    return pd.concat([
        load_dataset("schedules", year).to_pandas()
        for year in range(config.RATINGS_START_SEASON, end_season + 1)
    ], ignore_index=True)


def current_week(schedules: pd.DataFrame, season: int = config.CURRENT_SEASON) -> int:
    current = schedules.loc[schedules["season"].eq(season)]
    if current.empty:
        raise DataUnavailableError(f"No schedule for {season}.")
    unplayed = current.loc[current["home_score"].isna() | current["away_score"].isna()]
    return int(unplayed["week"].min()) if not unplayed.empty else int(current["week"].max()) + 1


def ratings_signature() -> str:
    """Include all settings that change fitted ratings or descriptive statistics."""
    keys = (
        "RATINGS_CACHE_VERSION", "RECENCY_HALF_LIFE_WEEKS", "RIDGE_ALPHA",
        "PREVIOUS_SEASON_WEIGHT", "RIDGE_TOLERANCE", "GARBAGE_TIME_QUARTER",
        "GARBAGE_TIME_WP_MIN", "GARBAGE_TIME_WP_MAX", "NEUTRAL_DOWNS",
        "NEUTRAL_WP_MIN", "NEUTRAL_WP_MAX", "TWO_MINUTE_SECONDS",
        "MAX_NFL_WEEK", "TEAMS", "TEAM_ALIASES",
    )
    payload = json.dumps({key: getattr(config, key) for key in keys}, sort_keys=True)
    return hashlib.sha256(payload.encode()).hexdigest()


@contextmanager
def rating_parameters(half_life: float, alpha: float):
    """Serial tuning context; always restore the locked defaults afterwards."""
    old = config.RECENCY_HALF_LIFE_WEEKS, config.RIDGE_ALPHA
    config.RECENCY_HALF_LIFE_WEEKS, config.RIDGE_ALPHA = half_life, alpha
    try:
        yield
    finally:
        config.RECENCY_HALF_LIFE_WEEKS, config.RIDGE_ALPHA = old


def precompute_ratings(
    schedules: pd.DataFrame,
    *,
    end_season: int = config.CURRENT_SEASON,
    path: Path | None = None,
    verbose: bool = True,
) -> pd.DataFrame:
    """Append only missing season/week pairs to one parquet, through current week.

    Existing snapshots are immutable (including after source corrections).
    Parameter mismatches raise rather than silently mixing incompatible ratings.
    For tuning, callers use a separate, explicitly parameter-specific file.
    """
    path = path or config.PROCESSED_DIR / "ratings_cache.parquet"
    signature = ratings_signature()
    if path.exists():
        cached = pd.read_parquet(path)
        if "ratings_signature" not in cached or set(cached["ratings_signature"]) != {signature}:
            raise ValueError(f"Incompatible ratings cache {path}; archive/remove it before rebuilding.")
        if cached.duplicated(["season", "as_of_week", "team"]).any():
            raise ValueError(f"Duplicate rows in ratings cache {path}.")
        counts = cached.groupby(["season", "as_of_week"]).size()
        if not counts.eq(len(config.TEAMS)).all():
            raise ValueError(f"Incomplete season/week pair in {path}.")
    else:
        cached = pd.DataFrame()
    existing = set() if cached.empty else set(
        cached[["season", "as_of_week"]].itertuples(index=False, name=None)
    )
    reg = schedules.loc[
        schedules["game_type"].eq("REG")
        & schedules["season"].between(config.RATINGS_START_SEASON, end_season)
    ]
    if end_season == config.CURRENT_SEASON:
        cutoff = current_week(schedules)
        reg = reg.loc[reg["season"].lt(end_season) | reg["week"].le(cutoff)]
    additions = []
    for season, season_games in reg.groupby("season", sort=True):
        season = int(season)
        weeks = sorted(set(season_games["week"].astype(int)))
        missing = [week for week in weeks if (season, week) not in existing]
        if not missing:
            continue
        pbp = pd.concat([
            load_pbp_for_ratings(season - 1), load_pbp_for_ratings(season)
        ], ignore_index=True)
        # Never publish snapshots when a completed preceding game has no PBP.
        completed = season_games.loc[
            season_games["home_score"].notna() & season_games["away_score"].notna()
            & season_games["week"].lt(max(missing))
        ]
        absent = set(completed["game_id"]) - set(pbp.loc[pbp["season"].eq(season), "game_id"])
        if absent:
            raise DataUnavailableError(f"Completed games missing PBP: {sorted(absent)}")
        season_additions = []
        for week in missing:
            ratings = get_ratings(season, week, pbp=pbp)
            ratings.attrs = {}  # Model diagnostics are not parquet metadata.
            ratings["ratings_signature"] = signature
            season_additions.append(ratings)
        additions.extend(season_additions)
        # Checkpoint by season so an interrupted first run can resume.
        frames = ([cached] if not cached.empty else []) + additions
        result = pd.concat(frames, ignore_index=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".parquet.tmp")
        result.to_parquet(temporary, index=False)
        temporary.replace(path)
        if verbose:
            print(f"Ratings cache: {season}, computed {len(missing)} missing weeks", flush=True)
    if not additions:
        result = cached
        if verbose:
            print("Ratings cache: all requested season/week pairs already present", flush=True)
    return result
