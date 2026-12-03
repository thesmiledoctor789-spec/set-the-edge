"""Descriptive holdout-only residual diagnostics, never used to train forecasts."""

import numpy as np
import pandas as pd
from scipy import stats

from src import config


def wilson_interval(wins: int, losses: int) -> tuple[float, float]:
    n = wins + losses
    if n == 0:
        return float("nan"), float("nan")
    z = stats.norm.ppf(0.5 + config.CONFIDENCE_LEVEL / 2)
    p = wins / n
    denominator = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denominator
    radius = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denominator
    return 100 * (center - radius), 100 * (center + radius)


def market_diagnostics(predictions: pd.DataFrame) -> pd.DataFrame:
    holdout = predictions.loc[predictions["season"].between(
        config.HOLDOUT_START_SEASON, config.CURRENT_SEASON
    )]
    records = []
    for target, model, market in (
        ("actual_margin", "projected_margin", "spread_line"),
        ("actual_total", "projected_total", "total_line"),
    ):
        data = holdout[[target, model, market]].replace([np.inf, -np.inf], np.nan).dropna()
        edge = data[model].to_numpy() - data[market].to_numpy()
        residual = data[target].to_numpy() - data[market].to_numpy()
        record = {
            "target": target.removeprefix("actual_"), "games": len(data),
            "start_season": config.HOLDOUT_START_SEASON, "end_season": config.CURRENT_SEASON,
        }
        if len(data) < 4 or np.std(edge) == 0 or np.std(residual) == 0:
            record.update(status="insufficient variation/data")
            records.append(record)
            continue
        correlation = stats.pearsonr(edge, residual)
        x = np.column_stack([np.ones(len(data)), data[market], edge])
        if np.linalg.matrix_rank(x) < 3:
            record.update(status="rank-deficient diagnostic regression")
            records.append(record)
            continue
        y = data[target].to_numpy()
        beta = np.linalg.lstsq(x, y, rcond=None)[0]
        errors = y - x @ beta
        variance = errors @ errors / (len(data) - x.shape[1])
        covariance = variance * np.linalg.inv(x.T @ x)
        standard_error = float(np.sqrt(covariance[-1, -1]))
        critical = stats.t.ppf(0.975, len(data) - x.shape[1])
        record.update({
            "status": "ok", "correlation": float(correlation.statistic),
            "correlation_p_value": float(correlation.pvalue),
            "edge_coefficient": float(beta[-1]), "edge_standard_error": standard_error,
            "edge_p_value": float(2 * stats.t.sf(abs(beta[-1] / standard_error), len(data) - 3)),
            "edge_ci_low": float(beta[-1] - critical * standard_error),
            "edge_ci_high": float(beta[-1] + critical * standard_error),
        })
        records.append(record)
    return pd.DataFrame(records)
