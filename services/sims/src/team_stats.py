"""Prior-season team-stat models and genuinely out-of-fold residual pairs."""

import numpy as np
import pandas as pd
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from src import config
from src.backtest_early import fair_snapshot_features
from src.data_loader import DataUnavailableError, cache_path, load_dataset
from src.features import TEAM_FEATURES, build_features
from src.game_model import fit_models, predict_games

STATS = (
    "points", "offensive_plays", "pass_attempts", "sacks", "rush_attempts",
    "passing_yards", "rushing_yards", "passing_tds", "rushing_tds", "interceptions", "field_goals",
)
PBP_COLUMNS = (
    "game_id", "posteam", "pass_attempt", "sack", "rush_attempt", "passing_yards",
    "rushing_yards", "pass_touchdown", "rush_touchdown", "interception", "field_goal_result",
)
RATE_FIELDS = (*TEAM_FEATURES, "net_overall", "net_pass", "net_rush", "qb_delta", "rest")
INPUTS = tuple(f"{role}_{field}" for role in ("own", "opp") for field in RATE_FIELDS) + (
    "team_projected_margin", "game_projected_total", "is_home", "neutral_site", "div_game", "week",
)


def actual_team_stats(pbp, schedules):
    completed = schedules.loc[
        schedules.game_type.eq("REG") & schedules.home_score.notna() & schedules.away_score.notna()
    ]
    data = pbp.loc[pbp.game_id.isin(completed.game_id) & pbp.posteam.notna()].copy()
    data["posteam"] = data.posteam.replace(config.TEAM_ALIASES)
    for col in PBP_COLUMNS[2:-1]:
        data[col] = pd.to_numeric(data[col], errors="coerce").fillna(0)
    # nflfastR's pass_attempt flag includes sacks; official pass attempts do not.
    data.loc[data.sack.eq(1), "pass_attempt"] = 0
    data["field_goals"] = data.field_goal_result.eq("made").astype(int)
    aggregate = data.groupby(["game_id", "posteam"]).agg(
        pass_attempts=("pass_attempt", "sum"), sacks=("sack", "sum"),
        rush_attempts=("rush_attempt", "sum"), passing_yards=("passing_yards", "sum"),
        rushing_yards=("rushing_yards", "sum"), passing_tds=("pass_touchdown", "sum"),
        rushing_tds=("rush_touchdown", "sum"), interceptions=("interception", "sum"),
        field_goals=("field_goals", "sum"),
    ).reset_index().rename(columns={"posteam": "team"})
    aggregate["offensive_plays"] = aggregate.pass_attempts + aggregate.sacks + aggregate.rush_attempts
    scores = []
    for game in completed.itertuples(index=False):
        for side in ("home", "away"):
            scores.append(dict(game_id=game.game_id, season=int(game.season), week=int(game.week),
                               team=config.TEAM_ALIASES.get(getattr(game, side + "_team"), getattr(game, side + "_team")),
                               points=getattr(game, side + "_score")))
    if not scores:
        return pd.DataFrame(columns=["game_id", "season", "week", "team", *STATS])
    result = pd.DataFrame(scores).merge(aggregate, on=["game_id", "team"], how="left", validate="one_to_one")
    missing = result.offensive_plays.isna()
    if missing.any():
        raise DataUnavailableError("Final games missing offensive PBP: " + ", ".join(result.loc[missing, "game_id"].unique()))
    return result


def load_actuals(schedules, end_season):
    parts = []
    prior_scores = load_dataset("schedules", 2016).to_pandas()
    for season in range(2016, end_season + 1):
        games = prior_scores if season == 2016 else schedules.loc[schedules.season.eq(season)]
        pbp = pd.read_parquet(cache_path("pbp", season), columns=list(PBP_COLUMNS))
        parts.append(actual_team_stats(pbp, games))
    return pd.concat(parts, ignore_index=True), prior_scores


def game_forecasts(features, prior_scores, end_season, *, margin_half_life_seasons=None):
    """2017 warm start uses 2016 only; later folds use the existing ridge game models."""
    previous = prior_scores.loc[
        prior_scores.game_type.eq("REG") & prior_scores.home_score.notna() & prior_scores.away_score.notna()
    ].copy()
    for side in ("home", "away"):
        previous[side + "_team"] = previous[side + "_team"].replace(config.TEAM_ALIASES)
    first = features.loc[features.season.eq(2017) & features.ratings_available & features.qb_available].copy()
    home_for = previous.groupby("home_team").home_score.mean()
    home_against = previous.groupby("home_team").away_score.mean()
    away_for = previous.groupby("away_team").away_score.mean()
    away_against = previous.groupby("away_team").home_score.mean()
    fallback = float(previous[["home_score", "away_score"]].to_numpy().mean())
    first["projected_home_score"] = [
        .5 * (home_for.get(h, fallback) + away_against.get(a, fallback))
        for h, a in zip(first.home_team, first.away_team)
    ]
    first["projected_away_score"] = [
        .5 * (away_for.get(a, fallback) + home_against.get(h, fallback))
        for h, a in zip(first.home_team, first.away_team)
    ]
    first["projected_margin"] = first.projected_home_score - first.projected_away_score
    first["projected_total"] = first.projected_home_score + first.projected_away_score
    first["training_max_season"] = 2016
    first["projection_method"] = "2016_prior_season_baseline"
    parts = [first]
    for season in range(2018, end_season + 1):
        target = features.loc[features.season.eq(season) & features.ratings_available & features.qb_available]
        if target.empty:
            continue
        model = fit_models(features, season, include_qb=True, margin_half_life_seasons=margin_half_life_seasons)
        predicted = predict_games(model, target)
        predicted["projection_method"] = "prior_season_ridge"
        parts.append(predicted)
    result = pd.concat(parts, ignore_index=True)
    if not result.training_max_season.lt(result.season).all():
        raise AssertionError("Game forecast used same/future-season training.")
    return result


def team_rows(game_predictions, actuals):
    records = []
    for g in game_predictions.itertuples(index=False):
        for side in ("home", "away"):
            opponent = "away" if side == "home" else "home"
            row = dict(
                game_id=g.game_id, season=int(g.season), week=int(g.week), side=side,
                team=getattr(g, side + "_team"), home_team=g.home_team, away_team=g.away_team,
                game_projected_margin=float(g.projected_margin), game_projected_total=float(g.projected_total),
                projected_points=float(getattr(g, "projected_" + side + "_score")),
                team_projected_margin=float(g.projected_margin) * (1 if side == "home" else -1),
                is_home=int(side == "home"), neutral_site=g.neutral_site, div_game=g.div_game,
                qb_name=getattr(g, side + "_starter_qb_name"), projection_method=g.projection_method,
            )
            for role, srcside in (("own", side), ("opp", opponent)):
                for field in RATE_FIELDS:
                    row[f"{role}_{field}"] = getattr(g, f"{srcside}_{field}", np.nan)
            records.append(row)
    result = pd.DataFrame(records).merge(
        actuals[["game_id", "team", *STATS]], on=["game_id", "team"], how="left", validate="one_to_one",
    )
    for col in INPUTS:
        result[col] = pd.to_numeric(result[col], errors="coerce")
    return result


def fit_stat_heads(train, test, *, fitted=None, return_models=False):
    output = test.copy()
    models = {} if fitted is None else fitted
    for stat in STATS:
        if fitted is None:
            valid = train[stat].notna() & np.isfinite(train[stat])
            if valid.sum() < config.SIMULATION_MIN_TRAINING_TEAM_GAMES:
                raise DataUnavailableError(f"Insufficient prior-season training examples for {stat}.")
            model = make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True),
                                  StandardScaler(), Ridge(alpha=config.SIMULATION_RIDGE_ALPHA))
            model.fit(train.loc[valid, list(INPUTS)], train.loc[valid, stat])
            models[stat] = model
        model = models[stat]
        output["predicted_" + stat] = model.predict(test[list(INPUTS)])
    return (output, models) if return_models else output


def stat_forecasts(rows, actuals, end_season):
    """The first fold is trained as a prior-team mean; no 2017 outcome is fitted."""
    first = rows.loc[rows.season.eq(2017)].copy()
    prior = actuals.loc[actuals.season.eq(2016)].groupby("team")[list(STATS)].mean()
    if prior.empty:
        raise DataUnavailableError("2016 team stats are required to initialize 2017 residuals.")
    for stat in STATS:
        first["predicted_" + stat] = first.team.map(prior[stat])
        if first["predicted_" + stat].isna().any():
            raise DataUnavailableError(f"Missing 2016 team baseline for {stat}.")
    first["stat_training_max_season"] = 2016
    parts = [first]
    for season in range(2018, end_season + 1):
        target = rows.loc[rows.season.eq(season)]
        if target.empty:
            continue
        train = rows.loc[rows.season.lt(season)]
        predicted = fit_stat_heads(train, target)
        predicted["stat_training_max_season"] = int(train.season.max())
        parts.append(predicted)
    result = pd.concat(parts, ignore_index=True)
    if not result.stat_training_max_season.lt(result.season).all():
        raise AssertionError("Stat projection used same/future-season training.")
    return result


def paired_residuals(predictions):
    labelled = predictions.dropna(subset=list(STATS))
    pairs = []
    for game_id, game in labelled.groupby("game_id", sort=False):
        if len(game) != 2 or set(game.side) != {"home", "away"}:
            continue
        row = dict(game_id=game_id, season=int(game.season.iloc[0]), week=int(game.week.iloc[0]))
        for side in ("home", "away"):
            team = game.loc[game.side.eq(side)].iloc[0]
            for stat in STATS:
                # Points are reconciled to the existing margin/total forecast.
                # Use that same reconciled forecast for the score residual.
                estimate = team.projected_points if stat == "points" else team["predicted_" + stat]
                row[f"{side}_{stat}"] = float(team[stat] - estimate)
        pairs.append(row)
    return pd.DataFrame(pairs).sort_values(["season", "week", "game_id"], ignore_index=True)


def build_components(schedules, ratings, qbs, *, season, margin_half_life_seasons=None, include_availability=False):
    actuals, prior_scores = load_actuals(schedules, season)
    features = fair_snapshot_features(build_features(schedules, ratings, qbs, qb_mode="pre_week"))
    games = game_forecasts(features, prior_scores, season, margin_half_life_seasons=margin_half_life_seasons)
    rows = team_rows(games, actuals)
    predictions = stat_forecasts(rows, actuals, season)
    if include_availability:
        from src.availability_effects import AvailabilityEffects
        from src.availability import load_availability
        effects = AvailabilityEffects(predictions, games, load_availability())
        games, predictions = effects.apply_components(games, predictions)
    return features, games, predictions, paired_residuals(predictions)
