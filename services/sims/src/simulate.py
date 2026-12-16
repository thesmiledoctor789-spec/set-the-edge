"""Team-level correlated simulation: python -m src.simulate --season 2026 --week 8."""

import argparse
import json

import numpy as np
import pandas as pd

from src import config
from src.backtest_early import fair_snapshot_features
from src.data_loader import DataUnavailableError
from src.features import build_features
from src.game_model import fit_models, predict_games
from src.odds import load_snapshots, utc_now
from src.odds_history import summarize_odds
from src.pick_context import prior_week_errors
from src.picks import load_review_holds
from src.prediction_log import kickoff_time
from src.qb_cache import precompute_qb_ratings
from src.qb_features import load_overrides
from src.ratings_cache import load_schedules, precompute_ratings
from src.simulation import residual_pool, simulate_game, summarize, validation_tables
from src.team_stats import (
    STATS, build_components, fit_stat_heads, team_rows,
)


def _game_dict(predictions):
    first = predictions.iloc[0]
    return {key: first[key] for key in ("game_id", "season", "week", "home_team", "away_team")}


def run_simulation(season, week, *, draws=None, seed=None, validate=True, existing_projections=None):
    draws = config.SIMULATION_DRAWS if draws is None else int(draws)
    if draws < 1:
        raise ValueError("Simulation draws must be positive.")
    if not 2018 <= season <= config.CURRENT_SEASON or not 1 <= week <= 18:
        raise ValueError("Simulation requires season 2018 through current season and regular-season week 1–18.")
    schedules = load_schedules(season)
    ratings = precompute_ratings(schedules, end_season=season)
    qbs = precompute_qb_ratings(schedules, end_season=season)
    print("Building season-only walk-forward team-stat forecasts and paired residuals...", flush=True)
    features, game_predictions, predictions, pairs = build_components(schedules, ratings, qbs, season=season)
    base_history_predictions = predictions.copy()
    if config.AVAILABILITY_ENABLED:
        from src.availability import load_availability
        from src.availability_effects import AvailabilityEffects
        from src.team_stats import paired_residuals
        effects = AvailabilityEffects(predictions, game_predictions, load_availability())
        game_predictions, predictions = effects.apply_components(game_predictions, predictions)
        pairs = paired_residuals(predictions)
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    predictions.to_parquet(config.PROCESSED_DIR / "team_stat_oof_predictions.parquet", index=False)
    pairs.to_parquet(config.PROCESSED_DIR / "team_game_paired_residuals.parquet", index=False)
    validation = []
    if validate:
        for year in range(2023, season + 1):
            _, pool = residual_pool(pairs, year)
            targets = predictions.loc[predictions.season.eq(year)].dropna(subset=list(STATS))
            for game_id, teams in targets.groupby("game_id", sort=True):
                if len(teams) != 2:
                    continue
                game = _game_dict(teams)
                simulated = simulate_game(game, teams, pool, draws=draws, seed=seed)
                validation.append(summarize(game, teams, simulated))
            print(f"Validation {year}: {targets.game_id.nunique()} completed games.", flush=True)
        validation_games = pd.DataFrame(validation)
        metrics, calibration = validation_tables(validation_games)
        validation_games.to_csv(config.PROCESSED_DIR / "simulation_validation_games.csv", index=False)
        metrics.to_csv(config.PROCESSED_DIR / "simulation_stat_validation.csv", index=False)
        calibration.to_csv(config.PROCESSED_DIR / "simulation_win_calibration.csv", index=False)
    else:
        metrics = calibration = pd.DataFrame()
    current_schedule = schedules.loc[schedules.season.eq(season) & schedules.game_type.eq("REG")]
    errors = prior_week_errors(current_schedule, season, week)
    metadata = {
        "season": season, "week": week, "draws": draws, "seed": seed if seed is not None else config.SIMULATION_SEED,
        "run_timestamp": utc_now().isoformat(),
        "residual_start_season": 2017, "residual_end_season": season - 1,
        "residual_games": int(pairs.season.lt(season).sum()),
        "first_fold": "2017 initialized exclusively from 2016 regular-season team averages",
        "weather": "historical kickoff weather and realized retractable roof excluded",
        "errors": errors,
    }
    from src.model_version import model_version
    metadata["model_version"] = model_version()
    if errors:
        metadata["status"] = "waiting_for_prior_week"
        summary, raw = pd.DataFrame(), pd.DataFrame()
    else:
        summary, raw = simulate_upcoming(
            schedules, ratings, qbs, features, base_history_predictions, pairs, season, week, draws, seed, existing_projections,
        )
        metadata["status"] = "complete"
        metadata["week_games"] = len(summary)
        if not raw.empty:
            raw.to_parquet(config.PROCESSED_DIR / f"simulations_week_{week}.parquet", index=False, compression="zstd")
            summary.to_csv(config.PROCESSED_DIR / f"simulation_week_{week}_summary.csv", index=False)
    with (config.PROCESSED_DIR / "simulation_run.json").open("w") as stream:
        json.dump(metadata, stream, indent=2, default=str)
    return summary, metrics, calibration, metadata


def simulate_upcoming(schedules, ratings, qbs, historical_features, history_predictions, pairs,
                      season, week, draws, seed, existing_projections=None, *, counterfactual_path=None):
    games = schedules.loc[schedules.season.eq(season) & schedules.week.eq(week)
                          & schedules.game_type.eq("REG")].copy()
    if games.empty:
        raise DataUnavailableError(f"No games scheduled in {season} week {week}.")
    from src.market_prior import add_market_prior
    games = add_market_prior(games, schedules)
    now = utc_now()
    future = [
        g.game_id for g in games.itertuples(index=False)
        if (kickoff_time(g) is not None and kickoff_time(g) > now
            and pd.isna(g.home_score) and pd.isna(g.away_score))
    ]
    games = games.loc[games.game_id.isin(future)]
    if games.empty:
        return pd.DataFrame(), pd.DataFrame()
    overrides = load_overrides()
    # Only unfinished, strictly future fixtures are passed here. Thus this mode
    # uses either user overrides or the cached prior-game QB, never a target-game starter.
    current_features = fair_snapshot_features(build_features(
        games, ratings, qbs, overrides=overrides, qb_mode="actual_starter",
    ))
    game_model = fit_models(historical_features, season, include_qb=True)
    base = predict_games(game_model, current_features)
    base["projection_method"] = "prior_season_ridge"
    quotes = summarize_odds(load_snapshots(), games, as_of=now)
    if existing_projections is not None:
        existing = existing_projections.set_index("game_id")
        for idx in base.index:
            game_id = base.loc[idx, "game_id"]
            if game_id in existing.index:
                for col in ("projected_margin", "projected_total", "projected_home_score", "projected_away_score"):
                    source = "baseline_"+col if "baseline_"+col in existing else col
                    base.loc[idx, col] = existing.loc[game_id, source]
        if {"consensus_spread", "consensus_total"}.issubset(existing.columns):
            quotes = quotes.drop(columns=["consensus_spread", "consensus_total"]).merge(
                existing.reset_index()[["game_id", "consensus_spread", "consensus_total"]],
                on="game_id", how="left", validate="one_to_one",
            )
    empty_actuals = pd.DataFrame(columns=["game_id", "team", *STATS])
    current_rows = team_rows(base, empty_actuals)
    train = history_predictions.loc[history_predictions.season.lt(season)]
    stat_predictions = fit_stat_heads(train, current_rows)
    for stat in STATS:
        stat_predictions["baseline_predicted_"+stat] = stat_predictions["predicted_"+stat]
    stat_predictions["baseline_projected_points"] = stat_predictions.projected_points
    if config.AVAILABILITY_ENABLED:
        from src.availability_weekly import adjust_live_stats, apply_game_availability
        stat_predictions = adjust_live_stats(stat_predictions, games)
        adjusted_base = apply_game_availability(base, games)
        if existing_projections is not None and "availability_applied" in existing_projections:
            table = existing_projections.set_index("game_id")
            for i, row in adjusted_base.iterrows():
                for col in ("projected_margin", "projected_total", "projected_home_score", "projected_away_score"):
                    adjusted_base.loc[i, col] = table.loc[row.game_id, col]
        for row in adjusted_base.itertuples(index=False):
            for side in ("home", "away"):
                mask = stat_predictions.game_id.eq(row.game_id) & stat_predictions.side.eq(side)
                stat_predictions.loc[mask, "projected_points"] = getattr(row, "projected_"+side+"_score")
    holds = load_review_holds(season, week, overrides)
    _, pool = residual_pool(pairs, season)
    summaries, raw, counterfactual = [], [], []
    quote_map = quotes.set_index("game_id")
    for game_id, teams in stat_predictions.groupby("game_id", sort=True):
        game = _game_dict(teams)
        quote = quote_map.loc[game_id]
        game["consensus_spread"], game["consensus_total"] = quote.consensus_spread, quote.consensus_total
        simulation = simulate_game(game, teams, pool, draws=draws, seed=seed)
        before = teams.copy()
        for stat in STATS:
            before["predicted_"+stat] = before["baseline_predicted_"+stat]
        before["projected_points"] = before.baseline_projected_points
        counterfactual.append(simulate_game(game, before, pool, draws=draws, seed=seed))
        summary = summarize(game, teams, simulation)
        pending = holds & {game["home_team"], game["away_team"]}
        summary["qb_review_required"] = bool(pending)
        summary["qb_review_teams"] = "|".join(sorted(pending))
        summary["odds_pull_timestamp"] = quote.odds_pull_timestamp
        for side in ("home", "away"):
            simulation[side + "_qb_name"] = summary[side + "_qb_name"]
        summaries.append(summary)
        raw.append(simulation)
    if counterfactual:
        folder = config.PROJECT_ROOT/"generated-artifacts"
        folder.mkdir(exist_ok=True)
        pd.concat(counterfactual, ignore_index=True).to_parquet(
            counterfactual_path or folder/f"availability_counterfactual_week_{week}.parquet",
            index=False, compression="zstd")
    return pd.DataFrame(summaries), pd.concat(raw, ignore_index=True)


def print_week_summary(summary):
    if summary.empty:
        print("No upcoming simulation summary available.")
        return
    columns = [
        "matchup", "away_qb_name", "home_qb_name", "away_projected_score", "home_projected_score",
        "win_probability_home", "consensus_spread", "home_cover_probability",
        "consensus_total", "over_probability", "qb_review_required",
    ]
    print("\nTEAM-LEVEL GAME SIMULATION")
    print(summary[columns].to_string(index=False, float_format=lambda x: f"{x:.3f}", na_rep="N/A"))
    if summary.qb_review_required.any():
        print("Provisional QB games remain in the simulation but cannot be officially locked until reviewed.")
    print("All team-stat means, medians, p10/p90 and paired raw draws saved under data/processed/.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--week", type=int, required=True)
    parser.add_argument("--draws", type=int, default=config.SIMULATION_DRAWS)
    parser.add_argument("--seed", type=int, default=config.SIMULATION_SEED)
    parser.add_argument("--skip-validation", action="store_true")
    args = parser.parse_args(argv)
    try:
        summary, metrics, calibration, metadata = run_simulation(
            args.season, args.week, draws=args.draws, seed=args.seed, validate=not args.skip_validation,
        )
        if not metrics.empty:
            print("\n2023–2026 HOLDOUT — TEAM-STAT VALIDATION")
            print(metrics.loc[metrics.season.eq("2023-2026_holdout")].to_string(index=False))
        if not calibration.empty:
            print("\nHOLDOUT WIN-PROBABILITY CALIBRATION")
            print(calibration.loc[calibration.season.eq("2023-2026_holdout")].to_string(index=False))
        print_week_summary(summary)
        print(json.dumps(metadata, indent=2, default=str))
        return 0 if metadata["status"] == "complete" else 1
    except (DataUnavailableError, ValueError, OSError) as exc:
        config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
        with (config.PROCESSED_DIR / "simulation_run.json").open("w") as stream:
            json.dump(dict(season=args.season, week=args.week, status="failed",
                           run_timestamp=utc_now().isoformat(), errors=[str(exc)]), stream, indent=2)
        print(f"SIMULATION STOPPED: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
