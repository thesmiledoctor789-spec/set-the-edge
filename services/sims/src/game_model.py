"""Separate regularized margin and total models with season-only walk-forward."""

from dataclasses import dataclass

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from src import config
from src.data_loader import DataUnavailableError
from src.features import CATEGORICAL_FEATURES, MODEL_FEATURES, NUMERIC_FEATURES, QB_NUMERIC_FEATURES


@dataclass
class GameModels:
    margin: Pipeline
    total: Pipeline
    prediction_season: int
    training_seasons: tuple[int, ...]
    training_games: int
    qb_enabled: bool = False
    margin_half_life_seasons: float = 0.0


def new_regression(*, include_qb: bool = False) -> Pipeline:
    numeric = NUMERIC_FEATURES + (QB_NUMERIC_FEATURES if include_qb else ())
    preprocess = ColumnTransformer([
        ("numeric", Pipeline([
            ("impute", SimpleImputer(strategy="median", keep_empty_features=True)),
            ("scale", StandardScaler()),
        ]), list(numeric)),
        ("roof", OneHotEncoder(handle_unknown="ignore", sparse_output=False),
         list(CATEGORICAL_FEATURES)),
    ])
    return Pipeline([
        ("features", preprocess),
        ("ridge", Ridge(alpha=config.GAME_MODEL_ALPHA)),
    ])


def fit_models(features: pd.DataFrame, prediction_season: int, *, include_qb: bool = False,
               margin_half_life_seasons: float | None = None) -> GameModels:
    training = features.loc[
        features["season"].lt(prediction_season) & features["eligible"]
    ]
    if training.empty:
        raise DataUnavailableError(f"No eligible training seasons before {prediction_season}.")
    if include_qb and ("qb_available" not in training or not training["qb_available"].all()):
        raise DataUnavailableError("Missing as-of QB features in eligible training games.")
    if not np.isfinite(training[["actual_margin", "actual_total"]].to_numpy()).all():
        raise ValueError("Training targets must be finite.")
    margin, total = new_regression(include_qb=include_qb), new_regression(include_qb=include_qb)
    columns = MODEL_FEATURES + (QB_NUMERIC_FEATURES if include_qb else ())
    x = training[list(columns)]
    half_life = config.MARGIN_RECENCY_HALF_LIFE_SEASONS if margin_half_life_seasons is None else margin_half_life_seasons
    if half_life < 0:
        raise ValueError("Margin half-life must be nonnegative (zero is uniform training).")
    weights = np.exp2(-(prediction_season - 1 - training.season) / half_life) if half_life else np.ones(len(training))
    weights = weights / np.mean(weights)  # Keep the ridge penalty's scale comparable.
    margin.fit(x, training["actual_margin"], ridge__sample_weight=weights)
    total.fit(x, training["actual_total"])
    return GameModels(
        margin, total, prediction_season,
        tuple(sorted(training["season"].unique().astype(int))), len(training), include_qb,
        float(half_life),
    )


def predict_games(models: GameModels, features: pd.DataFrame) -> pd.DataFrame:
    if not features["season"].eq(models.prediction_season).all():
        raise ValueError("Prediction rows must match model's held-out season.")
    if not features["ratings_available"].all():
        raise DataUnavailableError("Cannot predict games without as-of-week ratings.")
    output = features.copy()
    if models.qb_enabled and ("qb_available" not in features or not features["qb_available"].all()):
        raise DataUnavailableError("QB-enhanced projections require complete QB features.")
    x = features[list(MODEL_FEATURES + (QB_NUMERIC_FEATURES if models.qb_enabled else ()))]
    output["projected_margin"] = models.margin.predict(x)
    output["margin_half_life_seasons"] = models.margin_half_life_seasons
    output["projected_total"] = models.total.predict(x)
    output["projected_home_score"] = (output["projected_total"] + output["projected_margin"]) / 2
    output["projected_away_score"] = (output["projected_total"] - output["projected_margin"]) / 2
    output["spread_difference"] = output["projected_margin"] - output["spread_line"]
    output["total_difference"] = output["projected_total"] - output["total_line"]
    output["training_max_season"] = max(models.training_seasons)
    return output


def walk_forward(
    features: pd.DataFrame, seasons: tuple[int, ...] | list[int], *, include_qb: bool = False,
) -> pd.DataFrame:
    outputs = []
    for season in seasons:
        test = features.loc[features["season"].eq(season) & features["eligible"]]
        if test.empty:
            continue
        outputs.append(predict_games(fit_models(features, season, include_qb=include_qb), test))
    if not outputs:
        raise DataUnavailableError("No eligible evaluation games.")
    return pd.concat(outputs, ignore_index=True)


def qb_feature_coefficients(models: GameModels) -> pd.DataFrame:
    """Return standardized and original-unit partial ridge coefficients."""
    if not models.qb_enabled:
        raise ValueError("Model does not have QB features.")
    rows = []
    for target, pipeline in (("margin", models.margin), ("total", models.total)):
        numeric = NUMERIC_FEATURES + QB_NUMERIC_FEATURES
        scale = pipeline.named_steps["features"].named_transformers_["numeric"].named_steps["scale"].scale_
        coefficients = pipeline.named_steps["ridge"].coef_
        for feature in QB_NUMERIC_FEATURES:
            index = numeric.index(feature)
            rows.append({
                "prediction_season": models.prediction_season, "target": target,
                "feature": feature, "standardized_coefficient": coefficients[index],
                "points_per_epa": coefficients[index] / scale[index],
            })
    return pd.DataFrame(rows)
