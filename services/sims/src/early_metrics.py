"""Matched-sample early/midweek MAE, bet records, movement tests, and CLV."""

import numpy as np
import pandas as pd
from scipy.stats import linregress, pearsonr, t

from src import config
from src.backtest import selection_record
from src.market_diagnostic import wilson_interval


def evaluation_groups(data):
    for year in range(2020, config.CURRENT_SEASON + 1):
        yield "season", str(year), data.loc[data["season"].eq(year)]
    yield "all_available", "overall", data
    yield "headline_holdout", "2023-2026", data.loc[
        data["season"].between(config.HOLDOUT_START_SEASON, config.CURRENT_SEASON)
    ]


def movement_statistics(edge, movement):
    edge, movement = np.asarray(edge, dtype=float), np.asarray(movement, dtype=float)
    valid = np.isfinite(edge) & np.isfinite(movement)
    edge, movement = edge[valid], movement[valid]
    result = dict.fromkeys((
        "correlation", "correlation_p_value", "slope", "slope_standard_error",
        "slope_p_value", "slope_ci_low", "slope_ci_high", "intercept",
    ), np.nan)
    result.update(games=len(edge), status="insufficient_variation")
    if len(edge) < 3 or np.ptp(edge) == 0 or np.ptp(movement) == 0:
        return result
    correlation = pearsonr(edge, movement)
    regression = linregress(edge, movement)
    critical = t.ppf(0.975, len(edge) - 2)
    result.update(
        correlation=float(correlation.statistic), correlation_p_value=float(correlation.pvalue),
        slope=float(regression.slope), slope_standard_error=float(regression.stderr),
        slope_p_value=float(regression.pvalue), intercept=float(regression.intercept),
        slope_ci_low=float(regression.slope - critical * regression.stderr),
        slope_ci_high=float(regression.slope + critical * regression.stderr), status="ok",
    )
    return result


def evaluate_early(data):
    maes, records, movements, clvs = [], [], [], []
    for mode in ("pre_week", "actual_starter"):
        mode_data = data.loc[data["qb_mode"].eq(mode)]
        for scope, season, group in evaluation_groups(mode_data):
            for snapshot in ("EARLY", "MIDWEEK"):
                stage = group.loc[group["snapshot"].eq(snapshot) & group["fair_information"]]
                for target, line, closing in (
                    ("margin", "snapshot_spread", "closing_spread"),
                    ("total", "snapshot_total", "closing_total"),
                ):
                    base = {"qb_mode": mode, "scope": scope, "season": season,
                            "snapshot": snapshot, "target": target}
                    finite = np.isfinite(stage[[f"actual_{target}", f"projected_{target}", line, closing]]).all(axis=1)
                    matched = stage.loc[finite].copy()
                    maes.append({
                        **base, "games": len(matched),
                        "model_mae": (matched[f"projected_{target}"] - matched[f"actual_{target}"]).abs().mean(),
                        "snapshot_line_mae": (matched[line] - matched[f"actual_{target}"]).abs().mean(),
                        "closing_line_mae": (matched[closing] - matched[f"actual_{target}"]).abs().mean(),
                    })
                    # Movement/CLV do not need the score, but predictions are
                    # generated only for completed eligible backtest games.
                    movement_valid = np.isfinite(stage[[f"projected_{target}", line, closing]]).all(axis=1)
                    moving = stage.loc[movement_valid]
                    edge = moving[f"projected_{target}"] - moving[line]
                    change = moving[closing] - moving[line]
                    movements.append({**base, **movement_statistics(edge, change)})
                    for threshold in config.SIMULATED_CLV_THRESHOLDS:
                        picked = edge.abs().gt(threshold)
                        clv = np.sign(edge.loc[picked]) * change.loc[picked]
                        clvs.append({
                            **base, "disagreement_threshold": threshold, "bets": len(clv),
                            "mean_simulated_clv": clv.mean(),
                            "toward_model": int(clv.gt(config.OUTCOME_TOLERANCE).sum()),
                            "unchanged": int(clv.abs().le(config.OUTCOME_TOLERANCE).sum()),
                            "toward_model_pct": 100 * clv.gt(config.OUTCOME_TOLERANCE).mean() if len(clv) else np.nan,
                        })
                    if snapshot != "EARLY":
                        continue
                    # An ATS/OU result needs the early line and score, not a
                    # closing quote. Keep MAE's three-way comparison matched.
                    early_valid = np.isfinite(stage[[f"actual_{target}", f"projected_{target}", line]]).all(axis=1)
                    early_matched = stage.loc[early_valid]
                    categories = pd.cut(
                        (early_matched[f"projected_{target}"] - early_matched[line]).abs(),
                        config.DISAGREEMENT_BINS, labels=config.DISAGREEMENT_LABELS,
                        right=False, include_lowest=True,
                    )
                    for bucket in ("all",) + config.DISAGREEMENT_LABELS:
                        selected = early_matched if bucket == "all" else early_matched.loc[categories.eq(bucket)]
                        record = selection_record(selected, line, f"projected_{target}", f"actual_{target}")
                        low, high = wilson_interval(record["w"], record["l"])
                        records.append({**base, "bucket": bucket, "games": len(selected),
                                        **record, "ci_low": low, "ci_high": high})
    return tuple(pd.DataFrame(rows) for rows in (maes, records, movements, clvs))
