"""Persistent-skill QB ridge effects and team-QB context, strictly before a week."""

import json

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.linear_model import Ridge

from src import config
from src.data_loader import DataUnavailableError, cache_path, load_dataset
from src.ratings import filter_plays, recency_weights

QB_EXTRA_COLUMNS = (
    "qb_dropback", "qb_scramble", "passer_player_id", "passer_player_name",
    "rusher_player_id", "rusher_player_name", "game_date",
)


def load_qb_pbp(season: int) -> pd.DataFrame:
    path = cache_path("pbp", season)
    if not path.exists():
        load_dataset("pbp", season)
    return pd.read_parquet(path, columns=list(config.PBP_COLUMNS + QB_EXTRA_COLUMNS))


def identify_dropbacks(pbp: pd.DataFrame) -> pd.DataFrame:
    """All dropbacks for starter counts; no EPA/garbage-time selection here."""
    missing = set(QB_EXTRA_COLUMNS) - set(pbp)
    if missing:
        raise DataUnavailableError(f"QB PBP columns missing: {sorted(missing)}")
    data = pbp.loc[pbp["qb_dropback"].eq(1)].copy()
    scramble = data["qb_scramble"].eq(1)
    data["qb_id"] = data["passer_player_id"].where(~scramble, data["rusher_player_id"])
    data["qb_name"] = data["passer_player_name"].where(~scramble, data["rusher_player_name"])
    data["qb_id"] = data["qb_id"].fillna(config.QB_UNKNOWN_ID)
    data["qb_name"] = data["qb_name"].fillna("Unidentified QB")
    for column in ("posteam", "defteam", "home_team", "away_team"):
        data[column] = data[column].replace(config.TEAM_ALIASES)
    data["game_date"] = pd.to_datetime(data["game_date"])
    if data["game_date"].isna().any():
        raise DataUnavailableError("QB dropbacks have missing game dates.")
    return data


def prepare_dropbacks(pbp: pd.DataFrame) -> pd.DataFrame:
    """The QB fit uses the same play-quality/garbage filters as team ratings."""
    return filter_plays(identify_dropbacks(pbp))


def before_week(data: pd.DataFrame, season: int, week: int) -> pd.DataFrame:
    return data.loc[
        data["season"].lt(season) | (data["season"].eq(season) & data["week"].lt(week))
    ].copy()


def qb_weights(data: pd.DataFrame, as_of_date: pd.Timestamp) -> np.ndarray:
    """Calendar-day decay carries through both offseason gaps and team changes."""
    if config.QB_HALF_LIFE_SEASONS <= 0 or config.QB_MIN_WEIGHTED_DROPBACKS <= 0:
        raise ValueError("QB half-life and pooling threshold must be positive.")
    days = (as_of_date - data["game_date"]).dt.total_seconds().to_numpy() / 86400
    if (days < 0).any():
        raise ValueError("QB history contains plays after the as-of date.")
    return np.exp2(-days / (config.QB_HALF_LIFE_SEASONS * config.QB_SEASON_DAYS))


def _names(history: pd.DataFrame, schedules: pd.DataFrame, season: int, week: int) -> dict:
    """Names/aliases use prior history only, not future names or future roster data."""
    aliases = {}
    for qb_id, group in history.groupby("qb_id"):
        names = list(group["qb_name"].dropna().unique())
        aliases[qb_id] = [names[-1], set(names)]
    prior = before_week(schedules, season, week).sort_values(["season", "week"])
    for side in ("home", "away"):
        for qb_id, name in prior[[f"{side}_qb_id", f"{side}_qb_name"]].itertuples(index=False, name=None):
            if pd.notna(qb_id) and pd.notna(name) and qb_id in aliases:
                aliases[qb_id][0] = name
                aliases[qb_id][1].add(name)
    return aliases


def get_qb_ratings(
    season: int, week: int, *, pbp: pd.DataFrame | None = None,
    schedules: pd.DataFrame | None = None, prepared: bool = False,
    starter_history: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """QB rows, plus team context in attrs['team_context']; no target-week plays.

    Public calls take raw PBP by default. The cache may pass previously prepared
    dropbacks, but the time cutoff is ALWAYS re-applied before any fit/statistic.
    """
    if not config.RATINGS_START_SEASON <= season <= config.CURRENT_SEASON:
        raise ValueError("QB season outside configured range.")
    if isinstance(week, bool) or not isinstance(week, int) or not 1 <= week <= config.MAX_NFL_WEEK + 1:
        raise ValueError("Invalid QB as-of week.")
    if schedules is None:
        schedules = pd.concat([
            load_dataset("schedules", year).to_pandas()
            for year in range(config.START_SEASON, season + 1)
        ], ignore_index=True)
    target = schedules.loc[schedules["season"].eq(season) & schedules["week"].eq(week)]
    if target.empty:
        raise DataUnavailableError(f"No scheduled as-of date for {season} week {week}.")
    as_of_date = pd.to_datetime(target["gameday"]).min()
    if pd.isna(as_of_date):
        raise DataUnavailableError("Missing scheduled as-of date.")
    if pbp is None:
        pbp = pd.concat([load_qb_pbp(year) for year in range(config.START_SEASON, season + 1)], ignore_index=True)
    eligible = before_week(pbp, season, week)
    history = eligible if prepared else prepare_dropbacks(eligible)
    starters = (
        before_week(starter_history, season, week) if starter_history is not None
        else (eligible.copy() if prepared else identify_dropbacks(eligible))
    )
    if history.empty:
        raise DataUnavailableError("No pre-week QB dropbacks.")
    history = history.sort_values(["game_date", "game_id"], kind="stable")
    weights = qb_weights(history, as_of_date)
    history["qb_weight"] = weights
    counts = history.groupby("qb_id")["qb_weight"].sum()
    graduated = set(counts.loc[counts.ge(config.QB_MIN_WEIGHTED_DROPBACKS)].index)
    graduated.discard(config.QB_UNKNOWN_ID)
    ids = sorted(graduated) + [config.QB_REPLACEMENT_ID]
    qb_index = {qb_id: index for index, qb_id in enumerate(ids)}
    pooled_id = history["qb_id"].where(history["qb_id"].isin(graduated), config.QB_REPLACEMENT_ID)
    n, n_teams = len(history), len(config.TEAMS)
    rows = np.arange(n)
    team_index = {team: index for index, team in enumerate(config.TEAMS)}
    qb_design = csr_matrix((np.ones(n), (rows, pooled_id.map(qb_index))), shape=(n, len(ids)))
    offense = csr_matrix((np.ones(n), (rows, history["posteam"].map(team_index))), shape=(n, n_teams))
    defense = csr_matrix((np.ones(n), (rows, history["defteam"].map(team_index))), shape=(n, n_teams))
    home = (history["posteam"].eq(history["home_team"]) & history["location"].eq("Home")).astype(float)
    design = hstack([qb_design, offense, defense, csr_matrix(home.to_numpy().reshape(-1, 1))], format="csr")
    if config.QB_RIDGE_ALPHA <= 0:
        raise ValueError("QB_RIDGE_ALPHA must be positive.")
    model = Ridge(alpha=config.QB_RIDGE_ALPHA, solver="lsqr", tol=config.RIDGE_TOLERANCE)
    model.fit(design, history["epa"].to_numpy(), sample_weight=weights)
    coefficients = dict(zip(ids, model.coef_[:len(ids)]))
    replacement = coefficients[config.QB_REPLACEMENT_ID]
    names = _names(starters.sort_values(["game_date", "game_id"], kind="stable"), schedules, season, week)
    counts = counts.reindex(sorted(names), fill_value=0.0)
    records = []
    raw_counts = history.groupby("qb_id").size().reindex(counts.index, fill_value=0)
    for qb_id in counts.index:
        name, aliases = names[qb_id]
        records.append({
            "row_type": "qb", "qb_id": qb_id, "qb_name": name,
            "qb_aliases": json.dumps(sorted(aliases)), "qb_rating": coefficients.get(qb_id, replacement),
            "pooled": qb_id not in graduated, "weighted_dropbacks": float(counts[qb_id]),
            "raw_dropbacks": int(raw_counts[qb_id]),
        })
    pool_mask = ~history["qb_id"].isin(graduated)
    records.append({
        "row_type": "qb", "qb_id": config.QB_REPLACEMENT_ID, "qb_name": "Replacement QB",
        "qb_aliases": '["Replacement QB"]', "qb_rating": replacement, "pooled": True,
        "weighted_dropbacks": float(weights[pool_mask].sum()), "raw_dropbacks": int(pool_mask.sum()),
    })
    ratings = pd.DataFrame(records)
    ratings.insert(0, "as_of_week", week)
    ratings.insert(0, "season", season)
    # Current estimates of the QBs who generated the *team-rating* window.
    window = history.loc[history["season"].isin([season - 1, season])].copy()
    window["team_weight"] = recency_weights(window, season, week)
    window["current_qb_rating"] = window["qb_id"].map(coefficients).fillna(replacement)
    contexts = []
    for team in config.TEAMS:
        data = window.loc[window["posteam"].eq(team)]
        if data.empty or data["team_weight"].sum() <= 0:
            raise DataUnavailableError(f"No team-window QB dropbacks for {team}, {season} week {week}.")
        team_starters = starters.loc[starters["posteam"].eq(team)]
        latest = team_starters.sort_values(["game_date", "game_id"]).iloc[-1]
        recent = team_starters.loc[team_starters["game_id"].eq(latest["game_id"])]
        leader = recent.groupby("qb_id").size().sort_values(ascending=False, kind="stable").index[0]
        contexts.append({
            "season": season, "as_of_week": week, "row_type": "team", "team": team,
            "team_qb_average": float(np.average(data["current_qb_rating"], weights=data["team_weight"])),
            "assumed_qb_id": leader, "assumed_qb_name": names[leader][0],
            "last_qb_game_id": latest["game_id"],
        })
    ratings.attrs["team_context"] = pd.DataFrame(contexts)
    return ratings
