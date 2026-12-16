"""As-of QB starter assumptions, name overrides, and replacement-safe deltas."""

import json

import numpy as np
import pandas as pd

from src import config
from src.data_loader import DataUnavailableError


def load_overrides(path=None) -> pd.DataFrame:
    from src.simlab_store import enabled, overrides
    if path is None and enabled():
        data = overrides("qb")
    else:
        path = path or config.QB_OVERRIDES_PATH
        if not path.exists():
            raise DataUnavailableError(f"QB overrides file missing: {path}")
        data = pd.read_csv(path)
    if list(data.columns) != ["season", "week", "team", "qb_name"]:
        raise ValueError("QB overrides require columns season,week,team,qb_name.")
    if data.empty:
        return data
    if data.isna().any().any():
        raise ValueError("QB override rows cannot have empty fields.")
    for column in ("season", "week"):
        values = pd.to_numeric(data[column], errors="raise")
        if not values.eq(values.astype(int)).all():
            raise ValueError(f"QB override {column} must be an integer.")
        data[column] = values.astype(int)
    if not data["week"].between(1, config.MAX_NFL_WEEK).all():
        raise ValueError("QB override week is outside the NFL week range.")
    data["team"] = data["team"].astype(str).str.strip().str.upper().replace(config.TEAM_ALIASES)
    data["qb_name"] = data["qb_name"].astype(str).str.strip()
    if (~data["team"].isin(config.TEAMS)).any() or data["qb_name"].eq("").any():
        raise ValueError("QB override has an unknown team or blank QB name.")
    if data.duplicated(["season", "week", "team"]).any():
        raise ValueError("Duplicate QB override for a season/week/team.")
    return data


def credible(qb, replacement) -> float:
    """A quarterback's rating with a thin record pulled toward replacement level."""
    rating, floor = float(qb.qb_rating), float(replacement.qb_rating)
    dropbacks = getattr(qb, "weighted_dropbacks", None)
    if not config.QB_CREDIBILITY or bool(qb.pooled) or dropbacks is None or pd.isna(dropbacks):
        return rating
    span = config.QB_FULL_CREDIT_DROPBACKS - config.QB_MIN_WEIGHTED_DROPBACKS
    earned = min(1., max(0., (float(dropbacks) - config.QB_MIN_WEIGHTED_DROPBACKS) / span)) if span > 0 else 1.
    if earned >= 1:
        return rating  # an established quarterback's number is exactly what the fit gave
    weight = config.QB_ENTRY_CREDIT + (1 - config.QB_ENTRY_CREDIT) * earned
    return floor + weight * (rating - floor)


def add_qb_features(
    games: pd.DataFrame, snapshots: pd.DataFrame, overrides: pd.DataFrame | None = None,
    *, qb_mode: str = "actual_starter", override_ids: dict | None = None,
) -> pd.DataFrame:
    if qb_mode not in ("actual_starter", "pre_week"):
        raise ValueError("QB mode must be actual_starter or pre_week.")
    if qb_mode == "pre_week" and overrides is not None and not overrides.empty:
        raise ValueError("Pre-week mode does not use present-day QB overrides.")
    games = games.copy()
    qb_rows = snapshots.loc[snapshots["row_type"].eq("qb")]
    team_rows = snapshots.loc[snapshots["row_type"].eq("team")]
    if qb_rows.duplicated(["season", "as_of_week", "qb_id"]).any():
        raise ValueError("Duplicate QB snapshot IDs.")
    if team_rows.duplicated(["season", "as_of_week", "team"]).any():
        raise ValueError("Duplicate team-QB snapshot contexts.")
    # Only the weeks these games are played in are ever looked up. For one game
    # that is one week of some thousands of saved snapshots.
    wanted = pd.MultiIndex.from_arrays([games["season"].astype(int), games["week"].astype(int)]).unique()
    in_play = lambda frame: frame.loc[pd.MultiIndex.from_arrays(
        [frame["season"].astype(int), frame["as_of_week"].astype(int)]).isin(wanted)]
    qb_rows, team_rows = in_play(qb_rows), in_play(team_rows)
    qbs = {
        (int(row.season), int(row.as_of_week), row.qb_id): row
        for row in qb_rows.itertuples(index=False)
    }
    teams = {
        (int(row.season), int(row.as_of_week), row.team): row
        for row in team_rows.itertuples(index=False)
    }
    aliases = {}
    for row in qb_rows.itertuples(index=False):
        if row.qb_id == config.QB_REPLACEMENT_ID:
            continue
        for name in json.loads(row.qb_aliases):
            key = int(row.season), int(row.as_of_week), name.strip().casefold()
            aliases.setdefault(key, set()).add(row.qb_id)
    override_map = {} if overrides is None else {
        (int(row.season), int(row.week), row.team): row.qb_name
        for row in overrides.itertuples(index=False)
    }
    for side in ("home", "away"):
        records = []
        for game in games.itertuples(index=False):
            season, week = int(game.season), int(game.week)
            team = getattr(game, f"{side}_team")
            context = teams.get((season, week, team))
            if context is None:
                records.append({
                    f"{side}_starter_qb_id": None, f"{side}_starter_qb_name": None,
                    f"{side}_qb_source": "unavailable",
                    f"{side}_starter_qb_rating": np.nan, f"{side}_team_qb_average": np.nan,
                    f"{side}_qb_delta": np.nan, f"{side}_qb_delta_total": np.nan,
                    f"{side}_qb_replacement": None,
                })
                continue
            replacement = qbs.get((season, week, config.QB_REPLACEMENT_ID))
            if replacement is None:
                raise DataUnavailableError("QB snapshot lacks a learned replacement row.")
            if game.completed and qb_mode == "actual_starter":
                qb_id = getattr(game, f"{side}_qb_id", None)
                name = getattr(game, f"{side}_qb_name", None)
                if pd.isna(qb_id) or qb_id is None:
                    raise DataUnavailableError(f"Completed game {game.game_id} missing {side} starting QB.")
                source = "schedule (known starter)"
            elif (season, week, team) in override_map:
                name = override_map[(season, week, team)]
                matches = aliases.get((season, week, name.casefold()), set())
                roster_id = None if override_ids is None else override_ids.get(team)
                if roster_id is not None:
                    # Inference UI validates this ID against the as-of roster.
                    # Duplicate aliases in the source must not make us pick a
                    # different real quarterback with the same display name.
                    qb_id = roster_id
                    source = "override" if (season, week, roster_id) in qbs else "override (unseen name: replacement)"
                elif len(matches) > 1:
                    raise ValueError(f"Ambiguous QB override name: {name}")
                else:
                    qb_id = next(iter(matches)) if matches else f"unseen_override:{name.casefold()}"
                    source = "override" if matches else "override (unseen name: replacement)"
            else:
                qb_id, name = context.assumed_qb_id, context.assumed_qb_name
                source = f"most dropbacks in {context.last_qb_game_id}"
            qb = qbs.get((season, week, qb_id), replacement)
            if pd.isna(name) or name is None:
                name = qb.qb_name
            records.append({
                f"{side}_starter_qb_id": qb_id, f"{side}_starter_qb_name": name,
                f"{side}_qb_source": source, f"{side}_starter_qb_rating": credible(qb, replacement),
                f"{side}_team_qb_average": float(context.team_qb_average),
                f"{side}_qb_delta": credible(qb, replacement) - float(context.team_qb_average),
                f"{side}_qb_delta_total": float(qb.qb_rating - context.team_qb_average),
                f"{side}_qb_replacement": bool(qb.pooled),
            })
        extra = pd.DataFrame(records, index=games.index)
        games = pd.concat([games, extra], axis=1)
    games["qb_delta_difference"] = games["home_qb_delta"] - games["away_qb_delta"]
    games["qb_available"] = games[["home_qb_delta", "away_qb_delta"]].notna().all(axis=1)
    return games
