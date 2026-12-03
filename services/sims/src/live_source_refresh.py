"""Replace live roster/depth/injury sources without rebuilding training histories."""
import pandas as pd
from src import config
from src.player_usage import SKILL, regular
from src.availability import UNIT_MAP
from src.data_loader import load_dataset
import hashlib


def source_identity(bundle):
    """Order-independent identities of inference source tables, not fetch times."""
    players, layer = bundle["players"], bundle["effects"].layer
    tables = dict(skill_rosters=players.rosters, availability_rosters=layer.rosters,
                  depth=players.depth, injuries=players.injuries,
                  availability_injuries=layer.injuries, qb_defaults=bundle["qb_defaults"])
    result = {}
    for name, frame in tables.items():
        if "season" in frame:
            frame = frame.loc[frame.season.eq(bundle["season"])]
        if "week" in frame:
            frame = frame.loc[frame.week.le(bundle["week"]) | frame.week.isna()]
        if name == "qb_defaults":
            frame = frame.reset_index()
        frame = frame.reindex(sorted(frame.columns), axis=1).astype(str)
        hashes = pd.util.hash_pandas_object(frame, index=False).sort_values().values
        result[name] = hashlib.sha256(
            str(list(frame.columns)).encode() + hashes.tobytes()).hexdigest()
    return result


def replace_season(old, new, season):
    return pd.concat([old.loc[~old.season.eq(season)], new], ignore_index=True)


def refresh(bundle):
    season = bundle["season"]
    players, layer = bundle["players"], bundle["effects"].layer
    roster = regular(load_dataset("weekly_rosters", season).to_pandas())
    roster["team"] = roster.team.replace(config.TEAM_ALIASES)
    roster["player_id"], roster["player_name"] = roster.gsis_id, roster.full_name
    roster = roster.loc[roster.player_id.notna()].drop_duplicates(
        ["season", "week", "team", "player_id"], keep="last")
    cols = ["season", "week", "team", "player_id", "player_name", "position", "status"]
    players.rosters = replace_season(players.rosters,
        roster.loc[roster.position.isin(SKILL), cols], season)
    roster["unit"] = roster.depth_chart_position.map(UNIT_MAP).fillna(roster.position.map(UNIT_MAP))
    layer.rosters = replace_season(layer.rosters,
        roster.loc[roster.unit.notna(), [*cols, "unit", "pfr_id"]], season)
    depth = load_dataset("depth_charts", season).to_pandas()
    depth = depth.loc[depth.gsis_id.isin(players.rosters.player_id)]
    depth = depth[[c for c in ("season", "dt", "team", "club_code", "week", "gsis_id",
                               "depth_team", "pos_rank") if c in depth]].copy()
    depth["team_code"] = (depth.team if "team" in depth else depth.club_code).replace(config.TEAM_ALIASES)
    depth["_captured"] = pd.to_datetime(depth.dt, utc=True, errors="coerce") if "dt" in depth else pd.NaT
    players.depth = replace_season(players.depth, depth, season)
    injuries = regular(load_dataset("injuries", season).to_pandas())
    players.injuries = replace_season(players.injuries, injuries, season)
    layer.injuries = replace_season(layer.injuries, injuries, season)
    layer._rosters = {k: g for k, g in layer.rosters.groupby(["season", "team"], sort=False)}
    layer.cache.clear()
    players._depth_cache.clear()
    # All usage, snap, contract and efficiency histories and fitted objects
    # intentionally retain their weekly identity. Only a weekly refresh rebuilds
    # those. Never call build_history/_pbp_usage in an injury-only job.
    return bundle
