"""Leakage-safe, recency-weighted ridge EPA ratings and descriptive team rates."""

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.linear_model import Ridge

from src import config
from src.data_loader import DataUnavailableError, load_pbp_for_ratings


def filter_plays(pbp: pd.DataFrame) -> pd.DataFrame:
    """Keep valid run/pass EPA plays, removing no-plays and Q4 garbage time."""
    missing = set(config.PBP_COLUMNS) - set(pbp.columns)
    if missing:
        raise DataUnavailableError(f"PBP missing required columns: {sorted(missing)}")
    keep = (
        pbp["play_type"].isin(["pass", "run"])
        & pbp["qb_kneel"].fillna(0).eq(0)
        & pbp["qb_spike"].fillna(0).eq(0)
        & np.isfinite(pbp["epa"])
        & pbp["qtr"].notna()
        & pbp["game_id"].notna()
    )
    # nflverse encodes nullified penalty plays as play_type="no_play".
    # Also honor an explicit no_play flag if supplied by another PBP version.
    if "no_play" in pbp:
        keep &= pbp["no_play"].fillna(0).eq(0)
    fourth_quarter = pbp["qtr"].eq(config.GARBAGE_TIME_QUARTER)
    competitive = pbp["home_wp"].between(
        config.GARBAGE_TIME_WP_MIN, config.GARBAGE_TIME_WP_MAX
    )
    # Missing Q4 win probability cannot establish that a play is competitive.
    keep &= ~fourth_quarter | competitive
    plays = pbp.loc[keep].copy()
    for column in ("posteam", "defteam", "home_team", "away_team"):
        plays[column] = plays[column].replace(config.TEAM_ALIASES)
    plays = plays.dropna(subset=["posteam", "defteam", "home_team", "away_team"])
    teams = set(config.TEAMS)
    for column in ("posteam", "defteam", "home_team", "away_team"):
        unknown = set(plays[column]) - teams
        if unknown:
            raise DataUnavailableError(f"Unknown team codes in {column}: {unknown}")
    return plays


def select_as_of(pbp: pd.DataFrame, season: int, week: int) -> pd.DataFrame:
    """Apply the time cutoff BEFORE filtering, fitting, or computing statistics."""
    eligible = (
        (pbp["season"].eq(season) & pbp["week"].lt(week))
        | pbp["season"].eq(season - 1)
    )
    return pbp.loc[eligible & pbp["week"].between(1, config.MAX_NFL_WEEK)].copy()


def recency_weights(plays: pd.DataFrame, season: int, week: int) -> np.ndarray:
    """Decay by football week; skip offseason weeks and add a prior-year discount.

    Latest available prior-season week is adjacent to current week 1.
    The week immediately before the target has age zero. Bye weeks still age.
    """
    if config.RECENCY_HALF_LIFE_WEEKS <= 0:
        raise ValueError("RECENCY_HALF_LIFE_WEEKS must be positive.")
    if not 0 <= config.PREVIOUS_SEASON_WEIGHT <= 1:
        raise ValueError("PREVIOUS_SEASON_WEIGHT must be between zero and one.")
    previous = plays["season"].eq(season - 1)
    age = (week - 1 - plays["week"]).astype(float)
    if previous.any():
        last_prior_week = plays.loc[previous, "week"].max()
        age.loc[previous] = week - 1 + last_prior_week - plays.loc[previous, "week"]
    if (age < 0).any():
        raise ValueError("Recency weights received future plays; apply cutoff first.")
    weights = np.exp2(-age.to_numpy() / config.RECENCY_HALF_LIFE_WEEKS)
    weights *= np.where(previous.to_numpy(), config.PREVIOUS_SEASON_WEIGHT, 1.0)
    return weights


def _fit_split(plays: pd.DataFrame, label: str) -> tuple[pd.DataFrame, dict]:
    if plays.empty or plays["weight"].sum() <= 0:
        raise DataUnavailableError(f"No positive-weight {label} plays before cutoff.")
    if config.RIDGE_ALPHA <= 0:
        raise ValueError("RIDGE_ALPHA must be positive for identifiable team effects.")
    team_index = {team: index for index, team in enumerate(config.TEAMS)}
    n_teams = len(team_index)
    rows = np.arange(len(plays))
    offense = csr_matrix(
        (np.ones(len(plays)), (rows, plays["posteam"].map(team_index))),
        shape=(len(plays), n_teams),
    )
    defense = csr_matrix(
        (np.ones(len(plays)), (rows, plays["defteam"].map(team_index))),
        shape=(len(plays), n_teams),
    )
    # Neutral-site games have no home-field indicator.
    home = (
        plays["posteam"].eq(plays["home_team"])
        & plays["location"].eq("Home")
    ).astype(float).to_numpy().reshape(-1, 1)
    design = hstack([offense, defense, csr_matrix(home)], format="csr")
    model = Ridge(
        alpha=config.RIDGE_ALPHA,
        fit_intercept=True,
        solver="lsqr",
        tol=config.RIDGE_TOLERANCE,
    )
    model.fit(design, plays["epa"].to_numpy(), sample_weight=plays["weight"])
    output = pd.DataFrame(
        {
            f"off_{label}": model.coef_[:n_teams],
            f"def_{label}": model.coef_[n_teams:2 * n_teams],
        },
        index=pd.Index(config.TEAMS, name="team"),
    )
    output[f"net_{label}"] = output[f"off_{label}"] - output[f"def_{label}"]
    diagnostics = {
        "plays": len(plays),
        "weighted_plays": float(plays["weight"].sum()),
        "intercept": float(model.intercept_),
        "home_epa_coefficient": float(model.coef_[-1]),
    }
    return output, diagnostics


def _weighted_rate(plays: pd.DataFrame, outcome: pd.Series) -> pd.Series:
    numerator = (outcome.astype(float) * plays["weight"]).groupby(plays["posteam"]).sum()
    denominator = plays.groupby("posteam")["weight"].sum()
    return numerator / denominator.replace(0, np.nan)


def _descriptive_stats(plays: pd.DataFrame) -> pd.DataFrame:
    stats = pd.DataFrame(index=pd.Index(config.TEAMS, name="team"))
    stats["success_rate"] = _weighted_rate(plays, plays["epa"].gt(0))
    neutral = plays.loc[
        plays["down"].isin(config.NEUTRAL_DOWNS)
        & plays["home_wp"].between(config.NEUTRAL_WP_MIN, config.NEUTRAL_WP_MAX)
        & plays["half_seconds_remaining"].gt(config.TWO_MINUTE_SECONDS)
    ]
    stats["neutral_pass_rate"] = _weighted_rate(
        neutral, neutral["play_type"].eq("pass")
    )
    # Game weights prevent a game with more plays from counting more than once
    # in the denominator. These are qualifying offensive plays per team-game.
    games = plays.groupby(["posteam", "game_id"]).agg(
        plays=("game_id", "size"), game_weight=("weight", "first")
    ).reset_index()
    weighted_counts = (games["plays"] * games["game_weight"]).groupby(games["posteam"]).sum()
    weighted_games = games.groupby("posteam")["game_weight"].sum()
    stats["plays_per_game"] = weighted_counts / weighted_games.replace(0, np.nan)
    stats["sample_plays"] = plays.groupby("posteam").size().reindex(config.TEAMS, fill_value=0)
    stats["sample_games"] = games.groupby("posteam").size().reindex(config.TEAMS, fill_value=0)
    stats["weighted_plays"] = plays.groupby("posteam")["weight"].sum().reindex(
        config.TEAMS, fill_value=0.0
    )
    return stats


def get_ratings(
    season: int, week: int, *, pbp: pd.DataFrame | None = None
) -> pd.DataFrame:
    """Return ratings as of the START of week, never using that week's plays.

    Only season-1 plus season weeks < week can contribute, including every
    descriptive metric. `pbp` is optional dependency injection for tests.
    Missing teams are explicitly marked by sample counts; a ridge effect for
    a completely unseen team is zero (the league-centered prior).
    """
    if not config.START_SEASON <= season <= config.CURRENT_SEASON:
        raise ValueError("Season outside configured data range.")
    if isinstance(week, bool) or not isinstance(week, int) or not 1 <= week <= config.MAX_NFL_WEEK + 1:
        raise ValueError(f"Week must be an integer from 1 to {config.MAX_NFL_WEEK + 1}.")
    if pbp is None:
        seasons = [season]
        if season > config.START_SEASON:
            seasons.insert(0, season - 1)
        pbp = pd.concat([load_pbp_for_ratings(year) for year in seasons], ignore_index=True)
    selected = select_as_of(pbp, season, week)
    plays = filter_plays(selected)
    if plays.empty:
        raise DataUnavailableError(f"No qualifying plays before {season} week {week}.")
    plays["weight"] = recency_weights(plays, season, week)
    # A configured prior weight of zero must also exclude prior plays from stats.
    plays = plays.loc[plays["weight"].gt(0)].copy()
    result = pd.DataFrame(index=pd.Index(config.TEAMS, name="team"))
    diagnostics = {}
    for label, split in (
        ("overall", plays),
        ("pass", plays.loc[plays["play_type"].eq("pass")]),
        ("rush", plays.loc[plays["play_type"].eq("run")]),
    ):
        fitted, diagnostics[label] = _fit_split(split, label)
        result = result.join(fitted)
    result = result.join(_descriptive_stats(plays))
    result.insert(0, "as_of_week", week)
    result.insert(0, "season", season)
    result = result.reset_index().sort_values("net_overall", ascending=False, ignore_index=True)
    result.attrs["fits"] = diagnostics
    result.attrs["filtered_out_plays"] = len(selected) - len(plays)
    result.attrs["current_season_plays"] = int(plays["season"].eq(season).sum())
    result.attrs["previous_season_plays"] = int(plays["season"].eq(season - 1).sum())
    return result


def save_ratings(ratings: pd.DataFrame) -> None:
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    ratings.to_csv(config.PROCESSED_DIR / "team_ratings.csv", index=False)
