"""Fitted scores, margins, and totals, with home-positive market comparisons."""

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError
from src.features import build_features
from src.game_model import GameModels, predict_games

OUTPUT_COLUMNS = (
    "matchup", "projected_home_score", "projected_away_score",
    "projected_margin", "projected_total", "vegas_spread", "vegas_total",
    "spread_difference", "total_difference",
)


def next_unplayed_games(schedules: pd.DataFrame, season: int) -> tuple[int | None, pd.DataFrame]:
    """Choose the earliest week with unplayed games, even during a partial week."""
    required = {
        "season", "week", "game_id", "home_team", "away_team",
        "home_score", "away_score", "spread_line",
    }
    missing = required - set(schedules.columns)
    if missing:
        raise DataUnavailableError(f"Schedule missing columns: {sorted(missing)}")
    current = schedules.loc[schedules["season"].eq(season)].copy()
    if current.empty:
        raise DataUnavailableError(f"No schedule rows for season {season}.")
    unfinished = current.loc[current["home_score"].isna() | current["away_score"].isna()]
    if unfinished.empty:
        return None, unfinished
    if unfinished["week"].isna().any():
        raise DataUnavailableError("Unplayed schedule games have no assigned week.")
    week = int(unfinished["week"].min())
    games = unfinished.loc[unfinished["week"].eq(week)]
    sort_columns = [col for col in ("gameday", "gametime", "game_id") if col in games]
    return week, games.sort_values(sort_columns).copy()


def project_games(
    games: pd.DataFrame, ratings: pd.DataFrame, models: GameModels,
    qb_snapshots: pd.DataFrame | None = None, *, overrides: pd.DataFrame | None = None,
    qb_mode: str = "actual_starter",
    include_availability: bool = False,
) -> pd.DataFrame:
    """Use fitted regressions only; there is no placeholder conversion fallback."""
    if games.empty:
        return pd.DataFrame(columns=OUTPUT_COLUMNS)
    if ratings["team"].duplicated().any():
        raise ValueError("Ratings must contain exactly one row per team.")
    table = ratings.set_index("team")
    for game in games.itertuples(index=False):
        home = config.TEAM_ALIASES.get(game.home_team, game.home_team)
        away = config.TEAM_ALIASES.get(game.away_team, game.away_team)
        for team in (home, away):
            if team not in table.index or pd.isna(table.loc[team, "net_overall"]):
                raise DataUnavailableError(f"No net rating for scheduled team {team}.")
        # Cutoff metadata must match the projected season/week exactly.
        for team in (home, away):
            if (
                table.loc[team, "season"] != game.season
                or table.loc[team, "as_of_week"] != game.week
            ):
                raise ValueError("Projection season/week must match the ratings cutoff.")
    if models.qb_enabled and qb_snapshots is None:
        raise DataUnavailableError("QB-enhanced projections require cached QB snapshots.")
    features = build_features(games, ratings, qb_snapshots, overrides=overrides, qb_mode=qb_mode)
    predictions = predict_games(models, features)
    if include_availability:
        from src.availability_weekly import apply_game_availability
        predictions = apply_game_availability(predictions, games)
    predictions["matchup"] = predictions["away_team"] + " @ " + predictions["home_team"]
    predictions = predictions.rename(columns={"spread_line": "vegas_spread", "total_line": "vegas_total"})
    columns = list(OUTPUT_COLUMNS)
    if models.qb_enabled:
        columns = ["game_id"] + columns + [
            f"{side}_{field}" for side in ("home", "away") for field in (
                "starter_qb_id", "starter_qb_name", "qb_source",
                "starter_qb_rating", "team_qb_average", "qb_delta", "qb_replacement",
            )
        ]
    if include_availability:
        columns += ["availability_applied", "availability_margin_adjustment", "availability_total_adjustment"] + [
            "baseline_projected_"+f for f in ("margin", "total", "home_score", "away_score")]
    return predictions[columns].reset_index(drop=True)


def save_projections(projections: pd.DataFrame, week: int) -> None:
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    projections.to_csv(config.PROCESSED_DIR / f"projections_week_{week}.csv", index=False)
