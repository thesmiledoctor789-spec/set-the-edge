"""Training-only start uncertainty and as-of two-part QB rushing efficiencies."""

from functools import lru_cache

import numpy as np
import pandas as pd

from src import config
from src.data_loader import cache_path, DataUnavailableError

PATH = config.PROCESSED_DIR / "qb_start_training.csv"


@lru_cache(maxsize=1)
def actual_starters():
    """Outcome labels for fitting/diagnostics only. Never forecast identities."""
    parts = []
    for season in range(2017, config.CURRENT_SEASON+1):
        pbp = pd.read_parquet(cache_path("pbp", season), columns=[
            "game_id", "posteam", "play_id", "passer_player_id", "rusher_player_id",
            "pass_attempt", "qb_scramble", "season_type", "two_point_attempt"])
        stats = pd.read_parquet(cache_path("player_stats", season), columns=["player_id", "position"])
        ids = set(stats.loc[stats.position.eq("QB"), "player_id"])
        fill = pbp.passer_player_id.isna() & pbp.qb_scramble.eq(1)
        pbp.loc[fill, "passer_player_id"] = pbp.loc[fill, "rusher_player_id"]
        p = pbp.loc[pbp.season_type.eq("REG") & pbp.two_point_attempt.ne(1)
            & (pbp.pass_attempt.eq(1)|pbp.qb_scramble.eq(1)) & pbp.passer_player_id.isin(ids)].sort_values("play_id")
        p = p.drop_duplicates(["game_id", "posteam"]).rename(columns={"posteam": "team", "passer_player_id": "actual_starter_id"})
        p["team"], p["season"] = p.team.replace(config.TEAM_ALIASES), season
        parts.append(p[["game_id", "team", "season", "actual_starter_id"]])
    return pd.concat(parts, ignore_index=True)


def fit_start_training(data, efficiency, predictions, schedules):
    from src.player_project import prepare_team
    from src.prediction_log import kickoff_time
    labels = actual_starters().set_index(["game_id", "team"])
    fixtures = schedules.set_index("game_id")
    rows = []
    for team in predictions.loc[predictions.season.le(2023)].dropna(subset=["passing_yards"]).itertuples(index=False):
        if (team.game_id, team.team) not in labels.index:
            continue
        try:
            opponent = team.away_team if team.side == "home" else team.home_team
            p, _, fallback = prepare_team(data, efficiency, season=int(team.season), week=int(team.week),
                team=team.team, opponent=opponent, qb_name=team.qb_name,
                cutoff=kickoff_time(fixtures.loc[team.game_id]), historical=True, identity_only=True)
            projected = p.loc[p.is_starting_qb, "player_id"].iloc[0]
            actual = labels.loc[(team.game_id, team.team), "actual_starter_id"]
            rows.append(dict(season=int(team.season), game_id=team.game_id, team=team.team,
                projected_starter_id=projected, actual_starter_id=actual, fallback=fallback,
                started=projected == actual))
        except (ValueError, RuntimeError) as exc:
            rows.append(dict(season=int(team.season), game_id=team.game_id, team=team.team,
                             error=str(exc)))
    frame = pd.DataFrame(rows)
    frame.to_csv(PATH, index=False)
    start_probability.cache_clear()
    return frame


@lru_cache(maxsize=32)
def start_probability(season, fallback):
    if not PATH.exists():
        raise DataUnavailableError("Fit QB start uncertainty with python -m src.phase8_validate first.")
    frame = pd.read_csv(PATH)
    frame = frame.loc[frame.season.lt(season) & frame.season.le(2023)].dropna(subset=["started"])
    if frame.empty:
        return 1.
    outcomes = frame.started.astype(str).str.lower().eq("true").astype(float)
    global_rate = float(outcomes.mean())
    chosen = frame.fallback.astype(str).str.lower().eq(str(bool(fallback)).lower())
    strength = config.QB_START_PRIOR_STRENGTH
    return float((outcomes[chosen].sum()+strength*global_rate)/(chosen.sum()+strength))


def rushing_efficiencies(players, season, *, priors=None):
    result = players.copy()
    prior_path = config.PROCESSED_DIR/"qb_rushing_priors.csv"
    priors = (pd.read_csv(prior_path) if prior_path.exists() else pd.DataFrame()) if priors is None else priors
    priors = priors.loc[priors.season.lt(season)] if len(priors) else priors
    # Inputs are already recency-weighted, strictly prior-week snapshot sums.
    for col, count, default in (("scramble_yards_per_carry", "scrambles", 6.5),
                                ("designed_yards_per_carry", "designed_runs", 3.5)):
        if count == "scrambles":
            numerator, denominator = result.scramble_yards, result.scrambles
        else:
            numerator = result.non_scramble_yards
            denominator = result.designed_runs+result.kneels
        if len(priors):
            if count == "scrambles":
                default = float((priors.scramble_yards.sum()+20*default)/(priors.scrambles.sum()+20))
            else:
                default = float((priors.non_scramble_yards.sum()+20*default)/(priors.designed_runs.sum()+priors.kneels.sum()+20))
        strength = 10/np.sqrt(1+denominator/10)
        result[col] = ((numerator+strength*default)/(denominator+strength)).clip(.1, 15)
    return result
