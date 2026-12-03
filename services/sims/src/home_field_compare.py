"""Before/after recent-prior-season home-field correction; no holdout tuning."""

import time

import pandas as pd

from src import config
from src.calibration import fit_residual_scales
from src.game_model import fit_models, predict_games
from src.qb_cache import precompute_qb_ratings
from src.ratings_cache import load_schedules, precompute_ratings
from src.simulation import residual_pool, simulate_game, summarize, validation_tables
from src.team_stats import STATS, build_components


def matched_cohorts(results, summaries):
    result = pd.DataFrame(results)
    before = summaries.loc[summaries.model.eq("before")].set_index("game_id")
    for idx, row in result.iterrows():
        cohort = before if row.season == "2023-2026" else before.loc[before.season.eq(int(row.season))]
        ids = cohort.index[cohort.win_probability_home.between(.4, .6)]
        matching = summaries.loc[summaries.model.eq(row.model) & summaries.game_id.isin(ids)]
        actual = matching.home_points_actual.gt(matching.away_points_actual).astype(float) + .5 * matching.home_points_actual.eq(matching.away_points_actual)
        result.loc[idx, "matched_before_middle_games"] = len(matching)
        result.loc[idx, "matched_before_middle_bias_pp"] = 100 * float((matching.win_probability_home - actual).mean())
    return result


def compare():
    started = time.perf_counter()
    schedules = load_schedules()
    ratings = precompute_ratings(schedules)
    qbs = precompute_qb_ratings(schedules)
    results, calibration, summaries = [], [], []
    for label, lookback in (("before", 0), ("after", config.MARGIN_RECENCY_HALF_LIFE_SEASONS)):
        features, games, players, pairs = build_components(
            schedules, ratings, qbs, season=config.CURRENT_SEASON, margin_half_life_seasons=lookback,
        )
        if label == "before":
            selection = []
            for half_life in (0., 1., 2., 4.):
                errors = []
                for year in config.VALIDATION_SEASONS:
                    test = features.loc[features.season.eq(year) & features.eligible]
                    model = fit_models(features, year, include_qb=True, margin_half_life_seasons=half_life)
                    forecast = predict_games(model, test)
                    errors.extend((forecast.projected_margin - forecast.actual_margin).abs())
                selection.append(dict(half_life_seasons=half_life, validation_seasons="2019-2022",
                                      margin_mae=sum(errors)/len(errors), games=len(errors)))
            pd.DataFrame(selection).to_csv(config.PROCESSED_DIR / "home_field_training_selection.csv", index=False)
        output = []
        for season in range(2023, config.CURRENT_SEASON + 1):
            _, pool = residual_pool(pairs, season)
            target = players.loc[players.season.eq(season)].dropna(subset=list(STATS))
            for game_id, teams in target.groupby("game_id", sort=True):
                game = teams.iloc[0][["game_id", "season", "week", "home_team", "away_team"]].to_dict()
                output.append(summarize(game, teams, simulate_game(game, teams, pool)))
        scored = pd.DataFrame(output)
        _, bins = validation_tables(scored)
        bins["model"] = label
        calibration.append(bins)
        scored["model"] = label
        summaries.append(scored)
        for name, subset in [(str(s), g) for s, g in scored.groupby("season")] + [("2023-2026", scored)]:
            actual_margin = subset.home_points_actual - subset.away_points_actual
            middle = subset.win_probability_home.between(.4, .6)
            observed = subset.home_points_actual.gt(subset.away_points_actual).astype(float) + .5 * subset.home_points_actual.eq(subset.away_points_actual)
            results.append(dict(
                model=label, season=name, games=len(subset),
                margin_mae=float((actual_margin - subset.projected_margin).abs().mean()),
                middle_games=int(middle.sum()),
                middle_predicted_home_win=float(subset.loc[middle, "win_probability_home"].mean()),
                middle_actual_home_win=float(observed[middle].mean()),
                middle_home_bias_pp=100 * float((subset.loc[middle, "win_probability_home"] - observed[middle]).mean()),
            ))
        if label == "after":
            scales = [fit_residual_scales(games, year) for year in range(2018, config.CURRENT_SEASON + 1)]
            pd.DataFrame(scales).to_csv(config.PROCESSED_DIR / "residual_calibration.csv", index=False)
    result = matched_cohorts(results, pd.concat(summaries))
    result.to_csv(config.PROCESSED_DIR / "home_field_before_after.csv", index=False)
    pd.concat(calibration).to_csv(config.PROCESSED_DIR / "home_field_win_calibration.csv", index=False)
    pd.concat(summaries).to_csv(config.PROCESSED_DIR / "home_field_validation_games.csv", index=False)
    print(result.to_string(index=False))
    print(f"Home-field comparison runtime: {time.perf_counter()-started:.2f} seconds")


if __name__ == "__main__":
    compare()
