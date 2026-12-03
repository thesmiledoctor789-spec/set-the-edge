"""Identical-game centering/tie audit; does not tune game-model coefficients."""

import json
import time

import numpy as np
import pandas as pd

from src import config
from src.data_loader import cache_path
from src.player_usage import build_history
from src.qb_cache import precompute_qb_ratings
from src.ratings_cache import load_schedules, precompute_ratings
from src.simulation import residual_pool, simulate_game, summarize, validation_tables
from src.team_stats import STATS, build_components


def diagnostics():
    started = time.perf_counter()
    schedules = load_schedules()
    ratings, qbs = precompute_ratings(schedules), precompute_qb_ratings(schedules)
    _, _, predictions, pairs = build_components(schedules, ratings, qbs, season=config.CURRENT_SEASON)
    banks, games = [], []
    for season in range(2023, config.CURRENT_SEASON + 1):
        selected, effective = residual_pool(pairs, season)
        columns = [f"{side}_{stat}" for side in ("home", "away") for stat in STATS]
        original = selected[columns].to_numpy(float)
        for col, raw_mean, before, after in zip(columns, original.mean(axis=0),
                                               effective.mean(axis=0),
                                               (effective-effective.mean(axis=0)).mean(axis=0)):
            banks.append(dict(season=season, residual=col, bank_games=len(selected),
                raw_mean=raw_mean, effective_mean_before=before, effective_mean_after=after))
        targets = predictions.loc[predictions.season.eq(season)].dropna(subset=list(STATS))
        for game_id, teams in targets.groupby("game_id", sort=True):
            game = teams.iloc[0][["game_id", "season", "week", "home_team", "away_team"]].to_dict()
            for label, pool in (("before", effective), ("after", effective-effective.mean(axis=0))):
                row = summarize(game, teams, simulate_game(game, teams, pool))
                row["version"] = label
                games.append(row)
    games = pd.DataFrame(games)
    results, bins = [], []
    for version, version_games in games.groupby("version"):
        _, table = validation_tables(version_games)
        table["version"] = version
        bins.append(table)
        for label, group in [(str(y), g) for y, g in version_games.groupby("season")] + [("2023-2026", version_games)]:
            actual_margin = group.home_points_actual-group.away_points_actual
            actual_win = group.home_points_actual.gt(group.away_points_actual).astype(float) + .5*group.home_points_actual.eq(group.away_points_actual)
            results.append(dict(version=version, season=label, games=len(group),
                mean_projected_home_margin=group.projected_margin.mean(),
                mean_simulated_home_margin=group.simulated_mean_margin.mean(),
                mean_actual_home_margin=actual_margin.mean(),
                mean_simulated_home_win_probability=group.win_probability_home.mean(),
                actual_home_win_rate=actual_win.mean(),
                win_bias_pp=100*(group.win_probability_home-actual_win).mean(),
                margin_bias=(group.projected_margin-actual_margin).mean(),
                margin_mae=(group.projected_margin-actual_margin).abs().mean(),
                actual_ties=int(group.home_points_actual.eq(group.away_points_actual).sum())))
    bank = pd.DataFrame(banks)
    result = pd.DataFrame(results)
    result.to_csv(config.PROCESSED_DIR / "home_bias_diagnostics.csv", index=False)
    bank.to_csv(config.PROCESSED_DIR / "residual_bank_centering_audit.csv", index=False)
    pd.concat(bins).to_csv(config.PROCESSED_DIR / "home_bias_identical_game_calibration.csv", index=False)
    games.to_csv(config.PROCESSED_DIR / "home_bias_identical_games.csv", index=False)
    keys = ["game_id", "season"]
    b = games.loc[games.version.eq("before")].set_index(keys).sort_index()
    a = games.loc[games.version.eq("after")].set_index(keys).sort_index()
    assert a.index.equals(b.index)
    status = dict(runtime_seconds=time.perf_counter()-started, games=len(a),
        maximum_probability_change=float((a.win_probability_home-b.win_probability_home).abs().max()),
        residual_bank_already_centered=bool(bank.effective_mean_before.abs().max() < 1e-10),
        tie_convention="half a win in both simulated and actual win rates",
        note="Before is the existing centered simulator; after explicitly recenters it. No coefficients are retuned.")
    (config.PROCESSED_DIR / "home_bias_diagnostics_run.json").write_text(json.dumps(status, indent=2))
    print(result.to_string(index=False))
    print(bank.loc[bank.residual.isin(["home_points", "away_points"])].to_string(index=False))
    print(json.dumps(status, indent=2))
    passing_audit(predictions)


def passing_audit(predictions):
    """Gross PBP passing totals vs official player grading totals; net shown separately."""
    from src.data_loader import load_dataset
    official = []
    sacks = []
    for season in range(2024, config.CURRENT_SEASON+1):
        p = load_dataset("player_stats", season).to_pandas()
        p = p.loc[p.season_type.eq("REG")].copy()
        p["team"] = p.team.replace(config.TEAM_ALIASES)
        official.append(p.groupby(["season", "week", "team"], as_index=False).passing_yards.sum().rename(
            columns={"passing_yards": "official_player_gross_yards"}))
        plays = pd.read_parquet(cache_path("pbp", season),
            columns=["game_id", "posteam", "sack", "yards_gained"])
        sack = plays.loc[plays.sack.eq(1)].copy()
        sack["team"] = sack.posteam.replace(config.TEAM_ALIASES)
        sacks.append(sack.groupby(["game_id", "team"], as_index=False).yards_gained.sum().rename(
            columns={"yards_gained": "sack_net_yards"}))
    target = predictions.loc[predictions.season.ge(2024)].dropna(subset=["passing_yards"])
    check = target[["game_id", "season", "week", "team", "passing_yards"]].rename(
        columns={"passing_yards": "pbp_team_gross_yards"})
    check = check.merge(pd.concat(official), on=["season", "week", "team"], how="left", validate="one_to_one")
    check = check.merge(pd.concat(sacks), on=["game_id", "team"], how="left", validate="one_to_one")
    check["sack_net_yards"] = check.sack_net_yards.fillna(0)
    check["pbp_net_passing_yards"] = check.pbp_team_gross_yards + check.sack_net_yards
    check["gross_difference"] = check.pbp_team_gross_yards-check.official_player_gross_yards
    check.to_csv(config.PROCESSED_DIR / "passing_yardage_basis_audit.csv", index=False)
    print("Passing-yard basis: team PBP=gross; simulated QB ledger=gross; player grading=gross. "
          f"{len(check)} team-games; nonzero PBP/official differences: {int(check.gross_difference.ne(0).sum())}.")


if __name__ == "__main__":
    diagnostics()
