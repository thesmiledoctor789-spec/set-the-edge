"""Walk-forward evaluation and validation-only ratings-parameter tuning."""

import argparse
import json
from time import perf_counter

import numpy as np
import pandas as pd

from src import config
from src.calibration import fit_residual_scales
from src.features import build_features
from src.game_model import fit_models, qb_feature_coefficients, walk_forward
from src.market_diagnostic import market_diagnostics, wilson_interval
from src.qb_cache import precompute_qb_ratings
from src.ratings_cache import load_schedules, precompute_ratings, rating_parameters


def selection_record(frame: pd.DataFrame, market: str, prediction: str, target: str) -> dict:
    """No-picks are not pushes; pushes are selected games landing on the line."""
    valid = frame[[market, prediction, target]].notna().all(axis=1)
    data = frame.loc[valid]
    edge = data[prediction] - data[market]
    pick = edge.abs().gt(config.OUTCOME_TOLERANCE)
    performance = np.sign(edge[pick]) * (data.loc[pick, target] - data.loc[pick, market])
    wins = int(performance.gt(config.OUTCOME_TOLERANCE).sum())
    losses = int(performance.lt(-config.OUTCOME_TOLERANCE).sum())
    pushes = int(performance.abs().le(config.OUTCOME_TOLERANCE).sum())
    return {
        "w": wins, "l": losses, "p": pushes, "no_pick": int((~pick).sum()),
        "win_pct": 100 * wins / (wins + losses) if wins + losses else float("nan"),
    }


def summarize(predictions: pd.DataFrame) -> pd.DataFrame:
    """One row per season/bucket; ATS and OU have independently sized buckets."""
    rows = []
    for season, group in list(predictions.groupby("season")) + [("overall", predictions)]:
        for bucket in ("all",) + config.DISAGREEMENT_LABELS:
            row = {"season": str(season), "bucket": bucket}
            for prefix, market, prediction, target in (
                ("margin", "spread_line", "projected_margin", "actual_margin"),
                ("total", "total_line", "projected_total", "actual_total"),
            ):
                data = group.loc[group[[market, prediction, target]].notna().all(axis=1)]
                if bucket != "all":
                    categories = pd.cut(
                        (data[prediction] - data[market]).abs(),
                        config.DISAGREEMENT_BINS, labels=config.DISAGREEMENT_LABELS,
                        right=False, include_lowest=True,
                    )
                    data = data.loc[categories.eq(bucket)]
                row[f"{prefix}_n"] = len(data)
                row[f"{prefix}_model_mae"] = (data[prediction] - data[target]).abs().mean()
                row[f"{prefix}_vegas_mae"] = (data[market] - data[target]).abs().mean()
                record = selection_record(data, market, prediction, target)
                label = "ats" if prefix == "margin" else "ou"
                row.update({f"{label}_{key}": value for key, value in record.items()})
                low, high = wilson_interval(record["w"], record["l"])
                row[f"{label}_ci_low"], row[f"{label}_ci_high"] = low, high
            rows.append(row)
    return pd.DataFrame(rows)


def print_summary(summary: pd.DataFrame) -> None:
    print("\nWALK-FORWARD MAE (weeks 3+, matched nonmissing market lines)")
    columns = [
        "season", "margin_n", "margin_model_mae", "margin_vegas_mae",
        "total_n", "total_model_mae", "total_vegas_mae",
    ]
    print(summary.loc[summary["bucket"].eq("all"), columns].to_string(
        index=False, float_format=lambda x: f"{x:.3f}"
    ))
    record = summary[["season", "bucket"]].copy()
    for prefix in ("ats", "ou"):
        record[f"{prefix}_W-L-P"] = (
            summary[f"{prefix}_w"].astype(str) + "-"
            + summary[f"{prefix}_l"].astype(str) + "-"
            + summary[f"{prefix}_p"].astype(str)
        )
        record[f"{prefix}_win_pct"] = summary[f"{prefix}_win_pct"]
        record[f"{prefix}_no_pick"] = summary[f"{prefix}_no_pick"]
        record[f"{prefix}_95%_CI"] = (
            summary[f"{prefix}_ci_low"].map(lambda x: f"{x:.2f}")
            + "–" + summary[f"{prefix}_ci_high"].map(lambda x: f"{x:.2f}")
        )
    print("\nRECORDS BY ABSOLUTE MODEL/MARKET DISAGREEMENT ([lower, upper))")
    print(record.to_string(index=False, float_format=lambda x: f"{x:.2f}", na_rep="N/A"))


def tune_ratings(schedules: pd.DataFrame) -> pd.DataFrame:
    """Never construct tuning features or training data from seasons after 2022."""
    validation_end = max(config.VALIDATION_SEASONS)
    restricted = schedules.loc[schedules["season"].le(validation_end)].copy()
    results = []
    for half_life in config.HALF_LIFE_CANDIDATES:
        for alpha in config.RATINGS_ALPHA_CANDIDATES:
            started = perf_counter()
            with rating_parameters(half_life, alpha):
                path = config.PROJECT_ROOT / "generated-artifacts" / "tuning" / (
                    f"ratings_h{half_life:g}_a{alpha:g}.parquet"
                )
                ratings = precompute_ratings(
                    restricted, end_season=validation_end, path=path, verbose=False
                )
                features = build_features(restricted, ratings)
                predictions = walk_forward(features, config.VALIDATION_SEASONS)
                margin = (predictions["projected_margin"] - predictions["actual_margin"]).abs().mean()
                total = (predictions["projected_total"] - predictions["actual_total"]).abs().mean()
                result = {
                    "half_life": half_life, "ratings_alpha": alpha,
                    "validation_games": len(predictions),
                    "margin_mae": margin, "total_mae": total,
                    "objective": (margin + total) / 2,
                    "seconds": perf_counter() - started,
                }
                results.append(result)
                print("Validation 2019-2022: " + json.dumps(result), flush=True)
    result = pd.DataFrame(results).sort_values(
        ["objective", "half_life", "ratings_alpha"], ignore_index=True
    )
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    result.to_csv(config.PROCESSED_DIR / "tuning_results.csv", index=False)
    print("\nCHOSEN PARAMETERS (set these in config.py before the final backtest)")
    print(result.head(1).to_string(index=False))
    return result


def run_backtest(schedules: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    started = perf_counter()
    ratings = precompute_ratings(schedules)
    qb_snapshots = precompute_qb_ratings(schedules)
    features = build_features(schedules, ratings, qb_snapshots)
    features.to_parquet(config.PROCESSED_DIR / "game_features.parquet", index=False)
    seasons = list(range(config.TEST_START_SEASON, config.CURRENT_SEASON + 1))
    baseline = walk_forward(features, seasons)
    predictions = walk_forward(
        features, seasons, include_qb=True)
    if baseline["game_id"].tolist() != predictions["game_id"].tolist():
        raise ValueError("Before/after comparison must use exactly the same games.")
    baseline.to_csv(config.PROCESSED_DIR / "backtest_predictions_before_qb.csv", index=False)
    before = summarize(baseline)
    after = summarize(predictions)
    keep = ["season", "margin_n", "margin_model_mae", "margin_vegas_mae",
            "total_n", "total_model_mae", "total_vegas_mae"]
    comparison = before.loc[before["bucket"].eq("all"), keep].merge(
        after.loc[after["bucket"].eq("all"), keep], on="season", suffixes=("_before", "_after"),
        validate="one_to_one",
    )
    comparison.to_csv(config.PROCESSED_DIR / "qb_backtest_comparison.csv", index=False)
    change = qb_change_diagnostic(baseline, predictions)
    change.to_csv(config.PROCESSED_DIR / "qb_change_diagnostic.csv", index=False)
    # Preserve the existing phase-three predictions once; never compare a rerun
    # against itself or silently replace the pre-cleanup reference.
    reference_path = config.PROCESSED_DIR / "backtest_predictions_before_cleanup.csv"
    previous_path = config.PROCESSED_DIR / "backtest_predictions.csv"
    if not reference_path.exists() and previous_path.exists():
        previous = pd.read_csv(previous_path)
        if "model_version" not in previous or not previous["model_version"].eq(config.MODEL_VERSION).all():
            previous.to_csv(reference_path, index=False)
    if reference_path.exists():
        cleanup = cleanup_comparison(pd.read_csv(reference_path), predictions)
        cleanup.to_csv(config.PROCESSED_DIR / "qb_cleanup_comparison.csv", index=False)
        print("\nREDUNDANT-FEATURE CLEANUP: MATCHED-GAME MAE")
        print(cleanup.to_string(index=False, float_format=lambda x: f"{x:.6f}"))
        overall_cleanup = cleanup.loc[cleanup["season"].eq("overall")].iloc[0]
        for target in ("margin", "total"):
            if overall_cleanup[f"{target}_change"] > 0:
                print(f"NOTE: exact {target} MAE increased by {overall_cleanup[f'{target}_change']:.9f} points. "
                      "Removing a redundant ridge feature changes the penalty; no holdout retuning performed.")
    predictions["model_version"] = config.MODEL_VERSION
    calibration = pd.DataFrame([
        fit_residual_scales(predictions, season)
        for season in range(config.TEST_START_SEASON + 1, config.CURRENT_SEASON + 1)
    ])
    calibration.to_csv(config.PROCESSED_DIR / "residual_calibration.csv", index=False)
    diagnostic = market_diagnostics(predictions)
    diagnostic.to_csv(config.PROCESSED_DIR / "market_diagnostic.csv", index=False)
    coefficient_rows = [
        qb_feature_coefficients(fit_models(features, season, include_qb=True))
        for season in seasons if features.loc[features["season"].eq(season), "eligible"].any()
    ]
    coefficients = pd.concat(coefficient_rows, ignore_index=True)
    coefficients.to_csv(config.PROCESSED_DIR / "qb_feature_coefficients.csv", index=False)
    summary = after
    predictions.to_csv(config.PROCESSED_DIR / "backtest_predictions.csv", index=False)
    summary.to_csv(config.PROCESSED_DIR / "backtest_summary.csv", index=False)
    # Completed games cannot silently disappear due to absent ratings.
    missing = features.loc[
        features["completed"] & ~features["early_week"] & ~features["ratings_available"]
    ]
    if not missing.empty:
        raise ValueError(f"Completed eligible games missing ratings: {missing['game_id'].tolist()}")
    print("\nBEFORE/AFTER QB LAYER")
    print(comparison.to_string(index=False, float_format=lambda x: f"{x:.3f}"))
    print("\nHOLDOUT QB-CHANGE DIAGNOSTIC")
    print(change.to_string(index=False, float_format=lambda x: f"{x:.4f}"))
    print("\nPRIOR-SEASON OOF RESIDUAL CALIBRATION")
    print(calibration.tail(1).to_string(index=False))
    print("\nHOLDOUT MARKET-INFORMATION DIAGNOSTIC (2023+ ONLY)")
    print(diagnostic.to_string(index=False, float_format=lambda x: f"{x:.6f}"))
    print("\nCURRENT-SEASON QB DELTA COEFFICIENTS")
    print(coefficients.loc[coefficients["prediction_season"].eq(config.CURRENT_SEASON)].to_string(index=False))
    seconds = perf_counter() - started
    report = {
        "half_life_weeks": config.RECENCY_HALF_LIFE_WEEKS,
        "ratings_alpha": config.RIDGE_ALPHA, "game_model_alpha": config.GAME_MODEL_ALPHA,
        "validation_seasons": list(config.VALIDATION_SEASONS),
        "holdout_seasons": list(range(max(config.VALIDATION_SEASONS) + 1, config.CURRENT_SEASON + 1)),
        "backtest_seconds": seconds, "evaluated_games": len(predictions),
        "uncompleted_historical_games": features.loc[
            features["season"].lt(config.CURRENT_SEASON) & ~features["completed"], "game_id"
        ].tolist(),
        "missing_spread_lines": int(predictions["spread_line"].isna().sum()),
        "missing_total_lines": int(predictions["total_line"].isna().sum()),
        "qb_half_life_seasons": config.QB_HALF_LIFE_SEASONS,
        "qb_ridge_alpha": config.QB_RIDGE_ALPHA,
        "qb_pool_threshold": config.QB_MIN_WEIGHTED_DROPBACKS,
        "model_version": config.MODEL_VERSION,
        "qb_change_threshold": config.QB_CHANGE_THRESHOLD,
    }
    (config.PROCESSED_DIR / "backtest_run.json").write_text(json.dumps(report, indent=2) + "\n")
    print_summary(summary)
    print(f"\nFull backtest runtime: {seconds:.2f} seconds")
    print("Run details: " + json.dumps(report))
    print("2019-2022 are hyperparameter-validation years; only 2023+ are untouched holdouts.")
    return summary, predictions


def qb_change_diagnostic(baseline: pd.DataFrame, predictions: pd.DataFrame) -> pd.DataFrame:
    """Same holdout games before/after QB adjustment; strict > threshold."""
    data = predictions.loc[predictions["season"].between(config.HOLDOUT_START_SEASON, config.CURRENT_SEASON)].copy()
    before = baseline.set_index("game_id")
    if not data["game_id"].isin(before.index).all() or before.index.duplicated().any():
        raise ValueError("QB-change diagnostic requires unique matched baseline games.")
    changed = data[["home_qb_delta", "away_qb_delta"]].abs().max(axis=1).gt(config.QB_CHANGE_THRESHOLD)
    if data[["home_qb_delta", "away_qb_delta"]].isna().any().any():
        raise ValueError("QB-change diagnostic cannot silently classify missing deltas.")
    rows = []
    for label, group in (("QB change", data.loc[changed]), ("no change", data.loc[~changed])):
        row = {"group": label, "games": len(group), "threshold": config.QB_CHANGE_THRESHOLD}
        for target, market in (("margin", "spread_line"), ("total", "total_line")):
            actual = group[f"actual_{target}"]
            earlier = group["game_id"].map(before[f"projected_{target}"])
            row[f"{target}_mae_before"] = (earlier - actual).abs().mean()
            row[f"{target}_mae_after"] = (group[f"projected_{target}"] - actual).abs().mean()
            row[f"{target}_market_mae"] = (group[market] - actual).abs().mean()
            row[f"{target}_market_n"] = int(group[market].notna().sum())
        rows.append(row)
    return pd.DataFrame(rows)


def cleanup_comparison(previous: pd.DataFrame, current: pd.DataFrame) -> pd.DataFrame:
    data = current.merge(
        previous[["game_id", "projected_margin", "projected_total"]],
        on="game_id", suffixes=("", "_before_cleanup"), validate="one_to_one",
    )
    rows = []
    for season, group in list(data.groupby("season")) + [("overall", data)]:
        row = {"season": season, "games": len(group)}
        for target in ("margin", "total"):
            for suffix, label in (("_before_cleanup", "before"), ("", "after")):
                row[f"{target}_{label}"] = (group[f"projected_{target}{suffix}"] - group[f"actual_{target}"]).abs().mean()
            row[f"{target}_change"] = row[f"{target}_after"] - row[f"{target}_before"]
        rows.append(row)
    return pd.DataFrame(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tune", action="store_true", help="Tune only on 2019-2022")
    args = parser.parse_args()
    schedules = load_schedules()
    if args.tune:
        tune_ratings(schedules)
    else:
        run_backtest(schedules)


if __name__ == "__main__":
    main()
