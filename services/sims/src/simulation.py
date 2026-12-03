"""Correlated two-team bootstrap draws and distribution summaries."""

import hashlib

import numpy as np
import pandas as pd

from src import config
from src.data_loader import DataUnavailableError
from src.team_stats import STATS

COUNTS = tuple(stat for stat in STATS if stat not in ("passing_yards", "rushing_yards"))


def game_seed(game_id, seed=None):
    base = config.SIMULATION_SEED if seed is None else int(seed)
    return base + int.from_bytes(hashlib.sha256(game_id.encode()).digest()[:4], "big")


def residual_pool(pairs, prediction_season):
    selected = pairs.loc[pairs.season.between(2017, prediction_season - 1)].copy()
    columns = [f"{side}_{stat}" for side in ("home", "away") for stat in STATS]
    if len(selected) < config.SIMULATION_MIN_RESIDUAL_GAMES:
        raise DataUnavailableError(f"Too few prior-season paired residuals for {prediction_season}.")
    values = selected[columns].to_numpy(dtype=float)
    if not np.isfinite(values).all():
        raise DataUnavailableError("Paired residual library contains nonfinite values.")
    # Location centering preserves every covariance, including opponent covariance.
    values = values - values.mean(axis=0)
    return selected, values


def _match_score_mean(values, target, rng):
    """Integer/nonnegative draws with mean within one point/N of the model score."""
    if target < 0 or not np.isfinite(target):
        raise ValueError("Projected score must be finite and nonnegative.")
    values = np.maximum(np.rint(values), 0).astype(np.int32)
    desired_sum = int(round(target * len(values)))
    difference = desired_sum - int(values.sum())
    # Spread small location corrections over random draws, preserving shape.
    while difference:
        eligible = np.flatnonzero(values > 0) if difference < 0 else np.arange(len(values))
        if len(eligible) == 0:
            break
        amount = min(abs(difference), len(eligible))
        chosen = rng.choice(eligible, size=amount, replace=False)
        values[chosen] += 1 if difference > 0 else -1
        difference += -amount if difference > 0 else amount
    return values


def simulate_game(game, team_predictions, pool, *, draws=None, seed=None):
    draws = config.SIMULATION_DRAWS if draws is None else int(draws)
    if draws < 1:
        raise ValueError("Simulation count must be positive.")
    rng = np.random.default_rng(game_seed(str(game["game_id"]), seed))
    indices = rng.integers(0, len(pool), draws)
    sampled = pool[indices].reshape(draws, 2, len(STATS))
    result = pd.DataFrame({"simulation": np.arange(draws, dtype=np.int32)})
    for side_index, side in enumerate(("home", "away")):
        prediction = team_predictions.loc[team_predictions.side.eq(side)].iloc[0]
        for stat_index, stat in enumerate(STATS):
            base = float(prediction.projected_points if stat == "points" else prediction["predicted_" + stat])
            values = base + sampled[:, side_index, stat_index]
            if stat == "points":
                values = _match_score_mean(values, base, rng)
            elif stat in COUNTS:
                values = np.maximum(np.rint(values), 0).astype(np.int32)
            else:
                values = np.rint(values).astype(np.int32)  # Negative yardage is possible.
            result[f"{side}_{stat}"] = values
        result[f"{side}_offensive_plays"] = (
            result[f"{side}_pass_attempts"] + result[f"{side}_sacks"] + result[f"{side}_rush_attempts"]
        )
        for bounded, bound in (("passing_tds", "pass_attempts"), ("interceptions", "pass_attempts"),
                               ("rushing_tds", "rush_attempts"), ("field_goals", "offensive_plays")):
            result[f"{side}_{bounded}"] = np.minimum(result[f"{side}_{bounded}"], result[f"{side}_{bound}"])
        result[f"{side}_interceptions"] = np.minimum(
            result[f"{side}_interceptions"], result[f"{side}_pass_attempts"] - result[f"{side}_passing_tds"])
        result.loc[result[f"{side}_pass_attempts"].eq(result[f"{side}_interceptions"]), f"{side}_passing_yards"] = 0
        result.loc[result[f"{side}_rush_attempts"].eq(0), f"{side}_rushing_yards"] = 0
    for col in ("game_id", "season", "week", "home_team", "away_team"):
        result[col] = game[col]
    result["passing_yards_basis"] = "gross_excludes_sack_losses"
    return result


def summarize(game, predictions, draws):
    margin, total = draws.home_points - draws.away_points, draws.home_points + draws.away_points
    result = {key: game[key] for key in ("game_id", "season", "week", "home_team", "away_team")}
    result["matchup"] = f"{game['away_team']} @ {game['home_team']}"
    result["draws"] = len(draws)
    result["win_probability_home"] = float((margin.gt(0).mean() + .5 * margin.eq(0).mean()))
    for market, values, name in (("consensus_spread", margin, "home_cover"),
                                 ("consensus_total", total, "over")):
        line = game.get(market, np.nan)
        result[market] = line
        result[name + "_probability"] = (
            float(values.gt(line).mean() + .5 * values.eq(line).mean()) if pd.notna(line) else np.nan
        )
    for side in ("home", "away"):
        team = predictions.loc[predictions.side.eq(side)].iloc[0]
        result[side + "_qb_name"] = team.qb_name
        result[side + "_projected_score"] = float(team.projected_points)
        for stat in STATS:
            col = side + "_" + stat
            values = draws[col]
            result[col + "_mean"] = float(values.mean())
            result[col + "_median"] = float(values.median())
            result[col + "_p10"] = float(values.quantile(.1))
            result[col + "_p90"] = float(values.quantile(.9))
            result[col + "_actual"] = float(team.get(stat, np.nan))
    result["projected_margin"] = result["home_projected_score"] - result["away_projected_score"]
    result["projected_total"] = result["home_projected_score"] + result["away_projected_score"]
    result["simulated_mean_margin"] = float(margin.mean())
    result["simulated_mean_total"] = float(total.mean())
    return result


def validation_tables(summaries):
    records, calibration = [], []
    if summaries.empty:
        return pd.DataFrame(), pd.DataFrame()
    groups = [(str(s), d) for s, d in summaries.groupby("season", sort=True)]
    groups.append(("2023-2026_holdout", summaries.loc[summaries.season.between(2023, 2026)]))
    for label, games in groups:
        for stat in STATS:
            actual = pd.concat([games[f"{side}_{stat}_actual"] for side in ("home", "away")], ignore_index=True)
            median = pd.concat([games[f"{side}_{stat}_median"] for side in ("home", "away")], ignore_index=True)
            low = pd.concat([games[f"{side}_{stat}_p10"] for side in ("home", "away")], ignore_index=True)
            high = pd.concat([games[f"{side}_{stat}_p90"] for side in ("home", "away")], ignore_index=True)
            valid = actual.notna() & median.notna()
            records.append(dict(
                season=label, team_stat=stat, team_games=int(valid.sum()),
                median_mae=float((actual[valid] - median[valid]).abs().mean()),
                p10_p90_coverage=float(actual[valid].between(low[valid], high[valid]).mean()),
                mean_interval_width=float((high[valid] - low[valid]).mean()),
            ))
        home = games.home_points_actual
        away = games.away_points_actual
        valid = home.notna() & away.notna()
        predicted = games.loc[valid, "win_probability_home"]
        observed = home[valid].gt(away[valid]).astype(float) + .5 * home[valid].eq(away[valid])
        bucket = pd.cut(predicted, np.linspace(0, 1, 11), include_lowest=True)
        for interval in bucket.cat.categories:
            mask = bucket.eq(interval)
            calibration.append(dict(
                season=label, probability_bin=str(interval), games=int(mask.sum()),
                mean_predicted_home_win=float(predicted[mask].mean()),
                actual_home_win_rate=float(observed[mask].mean()),
            ))
    return pd.DataFrame(records), pd.DataFrame(calibration)
