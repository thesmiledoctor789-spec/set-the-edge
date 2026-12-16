"""One regular-season game per row, with strictly pre-week team features."""

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError

TEAM_FEATURES = (
    "off_overall", "def_overall", "off_pass", "def_pass", "off_rush", "def_rush",
    "neutral_pass_rate", "success_rate", "plays_per_game",
)
NUMERIC_FEATURES = (
    tuple(f"{side}_{field}" for side in ("home", "away") for field in TEAM_FEATURES)
    + ("net_diff_overall", "net_diff_pass", "net_diff_rush",
       "home_rest", "away_rest", "rest_difference", "div_game", "neutral_site",
       "temperature", "wind", "dome")
)
if config.MARKET_PRIOR:
    NUMERIC_FEATURES += ("market_prior_margin", "market_prior_total")
CATEGORICAL_FEATURES = ("roof",)
MODEL_FEATURES = NUMERIC_FEATURES + CATEGORICAL_FEATURES
QB_NUMERIC_FEATURES = ("home_qb_delta", "away_qb_delta")
# The total model reads the quarterback numbers without the thin-record pull
# (qb_features.credible): the pull makes margins more accurate and totals less.
QB_TOTAL_FEATURES = ("home_qb_delta_total", "away_qb_delta_total")


def build_features(
    schedules: pd.DataFrame, ratings: pd.DataFrame,
    qb_snapshots: pd.DataFrame | None = None, *, overrides: pd.DataFrame | None = None,
    qb_mode: str = "actual_starter",
    override_ids: dict | None = None,
) -> pd.DataFrame:
    required = {
        "game_id", "season", "week", "game_type", "home_team", "away_team",
        "home_score", "away_score", "home_rest", "away_rest", "div_game",
        "location", "roof", "temp", "wind", "spread_line", "total_line",
    }
    missing = required - set(schedules)
    if missing:
        raise DataUnavailableError(f"Schedule feature columns missing: {sorted(missing)}")
    games = schedules.loc[
        schedules["game_type"].eq("REG")
        & schedules["season"].ge(config.RATINGS_START_SEASON)
    ].copy()
    if games["game_id"].duplicated().any():
        raise ValueError("Feature input contains duplicate game IDs.")
    if ratings.duplicated(["season", "as_of_week", "team"]).any():
        raise ValueError("Ratings must be unique by season/week/team.")
    for side in ("home", "away"):
        games[f"{side}_team"] = games[f"{side}_team"].replace(config.TEAM_ALIASES)
        fields = list(TEAM_FEATURES) + [f"net_{kind}" for kind in ("overall", "pass", "rush")]
        selected = ratings[["season", "as_of_week", "team"] + fields].rename(columns={
            "as_of_week": "week", "team": f"{side}_team",
            **{field: f"{side}_{field}" for field in fields},
        })
        games = games.merge(
            selected, on=["season", "week", f"{side}_team"],
            how="left", validate="many_to_one",
        )
    from src.market_prior import add_market_prior
    games = add_market_prior(games, schedules)
    for kind in ("overall", "pass", "rush"):
        games[f"net_diff_{kind}"] = games[f"home_net_{kind}"] - games[f"away_net_{kind}"]
    games["rest_difference"] = games["home_rest"] - games["away_rest"]
    games["neutral_site"] = games["location"].eq("Neutral").astype(int)
    games["roof"] = games["roof"].fillna("unknown").astype(str)
    games["dome"] = games["roof"].isin(["dome", "closed"]).astype(int)
    games["temperature"] = pd.to_numeric(games["temp"], errors="coerce")
    games["wind"] = pd.to_numeric(games["wind"], errors="coerce")
    games.loc[games["dome"].eq(1), "temperature"] = config.DOME_TEMPERATURE_F
    games.loc[games["dome"].eq(1), "wind"] = 0.0
    games["actual_margin"] = games["home_score"] - games["away_score"]
    games["actual_total"] = games["home_score"] + games["away_score"]
    games["early_week"] = games["week"].lt(config.MIN_TRAINING_WEEK)
    games["ratings_available"] = games[[
        f"{side}_off_overall" for side in ("home", "away")
    ]].notna().all(axis=1)
    games["completed"] = games[["actual_margin", "actual_total"]].notna().all(axis=1)
    games["eligible"] = ~games["early_week"] & games["ratings_available"] & games["completed"]
    if qb_snapshots is not None:
        from src.qb_features import add_qb_features
        games = add_qb_features(games, qb_snapshots, overrides, qb_mode=qb_mode, override_ids=override_ids)
    return games.sort_values(["season", "week", "game_id"], ignore_index=True)
