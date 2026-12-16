"""Normal cover probabilities calibrated strictly on prior-season OOF errors."""

import hashlib
import json

import numpy as np
import pandas as pd
from scipy.stats import norm

from src import config
from src.data_loader import DataUnavailableError


def calibration_signature():
    from src.features import QB_NUMERIC_FEATURES
    from src.qb_cache import qb_signature
    payload = [config.MODEL_VERSION, config.GAME_MODEL_ALPHA, config.MIN_TRAINING_WEEK,
               list(QB_NUMERIC_FEATURES), qb_signature(), config.MARGIN_RECENCY_HALF_LIFE_SEASONS,
               # Appended only when the thin-record pull is on, so "off" keeps the old signature.
               *([config.QB_ENTRY_CREDIT, config.QB_FULL_CREDIT_DROPBACKS] if config.QB_CREDIBILITY else []),
               *(["market-prior-v1"] if config.MARKET_PRIOR else [])]
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def fit_residual_scales(predictions: pd.DataFrame, prediction_season: int) -> dict:
    history = predictions.loc[predictions["season"].lt(prediction_season)]
    if history.empty or not history["training_max_season"].lt(history["season"]).all():
        raise DataUnavailableError("Residual calibration needs prior-season walk-forward predictions.")
    result = {
        "prediction_season": prediction_season, "model_version": config.MODEL_VERSION,
        "calibration_max_season": int(history["season"].max()),
        "calibration_signature": calibration_signature(),
    }
    for target in ("margin", "total"):
        residual = (history[f"actual_{target}"] - history[f"projected_{target}"]).dropna()
        if len(residual) < 2 or not np.isfinite(residual).all() or residual.std(ddof=1) <= 0:
            raise DataUnavailableError(f"Insufficient finite {target} calibration residuals.")
        result[f"{target}_std"] = float(residual.std(ddof=1))
        result[f"{target}_n"] = len(residual)
        result[f"{target}_residual_mean"] = float(residual.mean())
    return result


def load_residual_scales(season: int) -> dict:
    path = config.PROCESSED_DIR / "residual_calibration.csv"
    if not path.exists():
        raise DataUnavailableError("Run python -m src.backtest first to fit residual standard deviations.")
    data = pd.read_csv(path)
    selected = data.loc[
        data["prediction_season"].eq(season) & data["model_version"].eq(config.MODEL_VERSION)
        & data["calibration_max_season"].lt(season)
        & data["calibration_signature"].eq(calibration_signature())
    ]
    if len(selected) != 1:
        raise DataUnavailableError(f"No leakage-safe calibration for {season}; rerun the backtest.")
    return selected.iloc[0].to_dict()


def add_cover_probabilities(projections: pd.DataFrame, scales: dict) -> pd.DataFrame:
    result = projections.copy()
    for target, side, opposite in (("margin", "home_cover", "away_cover"), ("total", "over", "under")):
        sigma = float(scales[f"{target}_std"])
        if not np.isfinite(sigma) or sigma <= 0:
            raise ValueError("Residual standard deviations must be finite and positive.")
        market = "spread" if target == "margin" else "total"
        for kind in ("consensus", "opening"):
            probability = norm.cdf((result[f"projected_{target}"] - result[f"{kind}_{market}"]) / sigma)
            result[f"{kind}_{side}_probability"] = probability
            result[f"{kind}_{opposite}_probability"] = 1 - probability
            result[f"{kind}_{market}_difference"] = result[f"projected_{target}"] - result[f"{kind}_{market}"]
    return result
