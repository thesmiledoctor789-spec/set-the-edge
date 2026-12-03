"""Incremental QB snapshots with a parameter signature and explicit pair checks."""

import hashlib
import json

import pandas as pd

from src import config
from src.qb_ratings import get_qb_ratings, identify_dropbacks, load_qb_pbp, prepare_dropbacks
from src.ratings_cache import current_week, ratings_signature


def qb_signature() -> str:
    values = {
        key: getattr(config, key) for key in (
            "QB_CACHE_VERSION", "QB_HALF_LIFE_SEASONS", "QB_SEASON_DAYS",
            "QB_MIN_WEIGHTED_DROPBACKS", "QB_RIDGE_ALPHA", "QB_REPLACEMENT_ID",
            "QB_UNKNOWN_ID",
        )
    }
    values["team_signature"] = ratings_signature()
    return hashlib.sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()


def precompute_qb_ratings(schedules: pd.DataFrame, *, end_season=None, path=None, verbose=True):
    end_season = config.CURRENT_SEASON if end_season is None else end_season
    path = path or config.PROCESSED_DIR / "qb_ratings_cache.parquet"
    signature = qb_signature()
    cached = pd.read_parquet(path) if path.exists() else pd.DataFrame()
    if not cached.empty:
        cached["pooled"] = cached["pooled"].astype("boolean")
    existing = set()
    if not cached.empty:
        if set(cached["qb_signature"]) != {signature}:
            raise ValueError(f"Incompatible QB cache {path}; archive/remove before rebuilding.")
        for pair, group in cached.groupby(["season", "as_of_week"]):
            teams = group.loc[group["row_type"].eq("team"), "team"]
            qbs = group.loc[group["row_type"].eq("qb"), "qb_id"]
            if set(teams) != set(config.TEAMS) or teams.duplicated().any() or qbs.duplicated().any() or config.QB_REPLACEMENT_ID not in set(qbs):
                raise ValueError(f"Incomplete or duplicate QB snapshot {pair}.")
            existing.add(pair)
    reg = schedules.loc[
        schedules["game_type"].eq("REG")
        & schedules["season"].between(config.RATINGS_START_SEASON, end_season)
    ]
    if end_season == config.CURRENT_SEASON:
        cutoff = current_week(schedules)
        reg = reg.loc[reg["season"].lt(end_season) | reg["week"].le(cutoff)]
    pairs = sorted(set(reg[["season", "week"]].itertuples(index=False, name=None)) - existing)
    if not pairs:
        if verbose:
            print("QB cache: all requested season/week pairs already present", flush=True)
        return cached
    # Read/filter each raw season once; narrow dropback history is bounded by the request.
    histories, starter_histories = [], []
    for year in range(config.START_SEASON, max(season for season, _ in pairs) + 1):
        raw = load_qb_pbp(year)
        histories.append(prepare_dropbacks(raw))
        starter_histories.append(identify_dropbacks(raw)[[
            "season", "week", "game_date", "game_id", "posteam", "qb_id", "qb_name",
        ]])
    history = pd.concat(histories, ignore_index=True)
    starter_history = pd.concat(starter_histories, ignore_index=True)
    del raw, histories, starter_histories
    parts = [cached] if not cached.empty else []
    for season in sorted(set(pair[0] for pair in pairs)):
        for _, week in [pair for pair in pairs if pair[0] == season]:
            ratings = get_qb_ratings(
                int(season), int(week), pbp=history, schedules=schedules,
                prepared=True, starter_history=starter_history,
            )
            context = ratings.attrs.pop("team_context")
            ratings.attrs = {}
            parts.extend([ratings, context])
        result = pd.concat(parts, ignore_index=True)
        # QB rows carry booleans; team-context rows intentionally carry NA.
        # Nullable boolean gives identical fresh-cache and parquet-read behavior.
        result["pooled"] = result["pooled"].astype("boolean")
        result["qb_signature"] = signature
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".parquet.tmp")
        result.to_parquet(temporary, index=False)
        temporary.replace(path)
        if verbose:
            print(f"QB cache: {season}, computed {sum(pair[0] == season for pair in pairs)} missing weeks", flush=True)
    return result
