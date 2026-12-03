"""Run the fitted NFL pipeline: python run_weekly.py [--season YEAR --week WEEK]."""

import argparse
import sys

import polars as pl

from src import config
from src.calibration import add_cover_probabilities, load_residual_scales
from src.data_loader import DataUnavailableError, cache_all_seasons, cache_path, load_dataset
from src.features import build_features
from src.game_model import fit_models, qb_feature_coefficients
from src.prediction_log import append_predictions, kickoff_time
from src.odds import OddsError, load_snapshots, pull_odds, utc_now
from src.odds_history import summarize_odds
from src.qb_cache import precompute_qb_ratings
from src.qb_features import load_overrides
from src.project_games import next_unplayed_games, project_games, save_projections
from src.ratings import get_ratings, save_ratings
from src.ratings_cache import current_week, load_schedules, precompute_ratings


def main(argv: list[str] | None = None, *, run_players: bool = True) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--week", type=int, help="Project every game in this regular-season week")
    parser.add_argument("--skip-odds", action="store_true",
                        help="Use saved lines only; deployment workflow uses its shared quota-guarded market collector")
    args = parser.parse_args(argv)
    season = args.season
    print(f"NFL fitted-model pipeline | season {season}", flush=True)
    print(
        f"Ratings ridge alpha={config.RIDGE_ALPHA:g}; half-life="
        f"{config.RECENCY_HALF_LIFE_WEEKS:g} weeks; "
        "team offense/defense coefficients centered at league mean 0."
    )
    try:
        if not config.RATINGS_START_SEASON < season <= config.CURRENT_SEASON:
            raise ValueError("Fitted projections need a season from 2018 through the current season.")
        cache_all_seasons(season)
        schedules = load_dataset("schedules", season).to_pandas()
        schedules = schedules.loc[schedules["game_type"].eq("REG")].copy()
        if args.week is None:
            week, games = next_unplayed_games(schedules, season)
        else:
            week = args.week
            games = schedules.loc[schedules["week"].eq(week)].copy()
            if games.empty:
                raise ValueError(f"No regular-season games in {season} week {week}.")
            if season == config.CURRENT_SEASON and week > current_week(schedules):
                raise ValueError("Future-week ratings are not available yet; choose the current or an earlier week.")
        if week is None:
            # Keep producing final ratings for a fully completed season.
            week = int(schedules["week"].max()) + 1
            print(f"\nSeason complete: final ratings as of week {week}.")
        else:
            print(f"\n{'Selected games' if args.week else 'Upcoming unplayed games'}: season {season}, week {week}")
            completed = schedules.loc[
                schedules["week"].eq(week)
                & schedules["home_score"].notna()
                & schedules["away_score"].notna()
            ]
            if not completed.empty and args.week is None:
                print(
                    f"Partial week: {len(completed)} completed game(s) excluded from "
                    "projections; ratings still use only earlier weeks."
                )
        # Do not publish incomplete pre-week ratings if results are available
        # but their PBP has not arrived at the source yet.
        previous_games = schedules.loc[
            schedules["week"].lt(week)
            & schedules["home_score"].notna()
            & schedules["away_score"].notna(),
            "game_id",
        ]
        pbp_ids = set(
            pl.read_parquet(cache_path("pbp", season), columns=["game_id"])["game_id"]
        )
        missing_games = set(previous_games) - pbp_ids
        if missing_games:
            raise DataUnavailableError(
                "Completed pre-cutoff games missing PBP: "
                + ", ".join(sorted(missing_games))
            )
        all_schedules = load_schedules(season)
        scales = load_residual_scales(season) if not games.empty else None
        if not args.skip_odds and not games.empty and any(
            (kickoff := kickoff_time(row)) and kickoff > utc_now()
            for row in games.itertuples(index=False)
        ):
            # Past explicit-week runs never fetch today's lines for past games.
            pull_odds(schedules, force=False)
        cached = precompute_ratings(all_schedules, end_season=season)
        qb_cached = precompute_qb_ratings(all_schedules, end_season=season)
        ratings = cached.loc[
            cached["season"].eq(season) & cached["as_of_week"].eq(week)
        ].drop(columns=["ratings_signature"]).copy()
        if ratings.empty:
            # Final post-regular-season summary is outside the requested cache.
            ratings = get_ratings(season, week)
        ratings = ratings.sort_values("net_overall", ascending=False, ignore_index=True)
        training_features = build_features(all_schedules, cached, qb_cached)
        models = fit_models(training_features, season, include_qb=True)
        projections = project_games(games, ratings, models, qb_cached, overrides=load_overrides(),
                                    include_availability=config.AVAILABILITY_ENABLED)
        if not projections.empty and config.AVAILABILITY_ENABLED:
            from src.availability_weekly import print_availability_report
            print_availability_report(projections, games)
        if not projections.empty:
            quotes = summarize_odds(load_snapshots(), games, as_of=utc_now())
            projections = projections.merge(quotes, on="game_id", validate="one_to_one")
            projections = add_cover_probabilities(projections, scales)
            projections["margin_std"], projections["total_std"] = scales["margin_std"], scales["total_std"]
            print(f"Normal residual SDs: margin={scales['margin_std']:.4f}, total={scales['total_std']:.4f}; "
                  f"calibrated only through season {int(scales['calibration_max_season'])}.")
            absent = projections.loc[
                projections["consensus_spread"].isna() | projections["consensus_total"].isna(), "matchup"
            ]
            for matchup in absent:
                print(f"DATA GAP: {matchup} has missing odds history; consensus/opening/probability is N/A, not nflverse.")
        print(
            f"Fitted on {models.training_games} games, seasons "
            f"{min(models.training_seasons)}–{max(models.training_seasons)} only."
        )
        save_ratings(ratings)
        if not games.empty:
            save_projections(projections, week)
            logged = append_predictions(projections, games)
            print(f"Appended {logged} projection(s) to data/logs/predictions.csv (past rows preserved).")
        print(
            f"Rating sample: {int(ratings['sample_plays'].sum()):,} qualifying plays "
            "(current + prior season)"
        )
        columns = [
            "team", "off_overall", "def_overall", "net_overall",
            "off_pass", "def_pass", "net_pass", "off_rush", "def_rush", "net_rush",
        ]
        for title, subset in (
            ("TOP 5 TEAMS BY OVERALL NET EPA/PLAY", ratings.head(5)),
            ("BOTTOM 5 TEAMS BY OVERALL NET EPA/PLAY", ratings.tail(5)),
        ):
            print(f"\n{title}")
            print(subset[columns].to_string(index=False, float_format=lambda x: f"{x:.4f}"))
        print(
            "\nSpreads: positive = home favored; negative = away favored. "
            "Difference = model - Vegas."
        )
        print("Margin and total use separate fitted ridge regressions, not the phase-one conversion.")
        qb_current = qb_cached.loc[
            qb_cached["row_type"].eq("qb") & qb_cached["season"].eq(season)
            & qb_cached["as_of_week"].eq(week)
        ].copy()
        if not qb_current.empty:
            qb_current.to_csv(config.PROCESSED_DIR / "qb_ratings_current.csv", index=False)
            ranked = qb_current.loc[qb_current["pooled"].eq(False)].sort_values("qb_rating", ascending=False)
            columns = ["qb_name", "qb_rating", "weighted_dropbacks"]
            print(f"\nQB half-life={config.QB_HALF_LIFE_SEASONS:g} seasons; alpha={config.QB_RIDGE_ALPHA:g}; "
                  f"replacement threshold={config.QB_MIN_WEIGHTED_DROPBACKS:g} weighted dropbacks.")
            for title, subset in (("TOP 10 QB RATINGS", ranked.head(10)), ("BOTTOM 10 QB RATINGS", ranked.tail(10))):
                print(f"\n{title}")
                print(subset[columns].to_string(index=False, float_format=lambda x: f"{x:.4f}"))
            replacement = qb_current.loc[qb_current["qb_id"].eq(config.QB_REPLACEMENT_ID)].iloc[0]
            print(f"Replacement QB EPA effect: {replacement['qb_rating']:.6f}; "
                  f"pooled weighted dropbacks: {replacement['weighted_dropbacks']:.1f}")
        print("\nFITTED QB DELTA COEFFICIENTS")
        print(qb_feature_coefficients(models).to_string(index=False, float_format=lambda x: f"{x:.6f}"))
        if games.empty:
            print("No unplayed games remain; no projections file written.")
        else:
            print("\nASSUMED STARTING QBs")
            game_lookup = {row.game_id: row for row in games.itertuples(index=False)}
            for projection in projections.itertuples(index=False):
                game = game_lookup[projection.game_id]
                for side in ("home", "away"):
                    print(
                        f"{getattr(game, side + '_team')}: "
                        f"{getattr(projection, side + '_starter_qb_name')} "
                        f"({getattr(projection, side + '_qb_source')}); "
                        f"QB delta {getattr(projection, side + '_qb_delta'):.6f}"
                    )
            print(f"\nWEEK {week} PROJECTIONS")
            display = ["matchup", "projected_margin", "projected_total",
                       "consensus_spread", "opening_spread", "consensus_spread_difference", "opening_spread_difference",
                       "consensus_total", "opening_total", "consensus_total_difference", "opening_total_difference",
                       "consensus_home_cover_probability", "consensus_away_cover_probability",
                       "consensus_over_probability", "consensus_under_probability"]
            print(projections[display].to_string(index=False, float_format=lambda x: f"{x:.2f}", na_rep="N/A"))
            missing_lines = int(projections["vegas_spread"].isna().sum())
            if missing_lines:
                print(f"DATA GAP: {missing_lines} game(s) have no spread_line; comparison is N/A.")
            missing_totals = int(projections["vegas_total"].isna().sum())
            if missing_totals:
                print(f"DATA GAP: {missing_totals} game(s) have no total_line; comparison is N/A.")
        unseen = ratings.loc[ratings["sample_plays"].eq(0), "team"].tolist()
        if unseen:
            print(f"DATA GAP: no qualifying sample for {unseen}; ridge ratings shrink to zero.")
        print("\nSaved: data/processed/team_ratings.csv")
        if not games.empty:
            print(f"Saved: data/processed/projections_week_{week}.csv")
            if season == config.CURRENT_SEASON:
                from src.simulate import print_week_summary, run_simulation
                simulation_summary, _, _, simulation_status = run_simulation(
                    season, week, validate=False, existing_projections=projections,
                )
                print_week_summary(simulation_summary)
                if simulation_status["errors"]:
                    raise DataUnavailableError("; ".join(simulation_status["errors"]))
                if not simulation_summary.empty and run_players:
                    from src.player_project import project_week
                    project_week(season, week)
        return 0
    except (DataUnavailableError, ValueError, OddsError) as exc:
        print(f"\nPIPELINE ERROR: {exc}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    exit_code = main()
    if exit_code == 0:
        try:
            from src.publish import publish_current

            result = publish_current()
            print(f"Published display snapshot ({result['bytes']} bytes).", flush=True)
        except Exception as exc:
            print(f"\nPIPELINE FINISHED, BUT DISPLAY PUBLISH FAILED: {exc}", file=sys.stderr, flush=True)
            exit_code = 2
    raise SystemExit(exit_code)
