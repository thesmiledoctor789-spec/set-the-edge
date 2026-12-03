"""2024–present season-only team forecasts, as-of player forecasts and simple baselines."""

import json
import time

import numpy as np
import pandas as pd

from src import config
from src.player_efficiency import PlayerEfficiency
from src.player_project import project_team
from src.player_sim import PLAYER_STATS
from src.player_usage import build_history
from src.prediction_log import kickoff_time
from src.qb_cache import precompute_qb_ratings
from src.ratings_cache import load_schedules, precompute_ratings
from src.simulation import residual_pool, simulate_game
from src.team_stats import STATS, build_components

ACTUAL = dict(zip(PLAYER_STATS, (
    "attempts", "completions", "passing_yards", "passing_tds", "passing_interceptions",
    "carries", "rushing_yards", "rushing_tds", "targets", "receptions", "receiving_yards", "receiving_tds",
)))


def baseline_values(history, season, week):
    past = history.loc[
        (history.season.lt(season) | (history.season.eq(season) & history.week.lt(week)))
        & history.snap_share.gt(0)
    ].sort_values(["season", "week"])
    cols = list(dict.fromkeys(ACTUAL.values()))
    trailing = past.groupby("player_id", sort=False).tail(4).groupby("player_id")[cols].mean()
    ytd = past.loc[past.season.eq(season)].groupby("player_id")[cols].mean()
    return trailing, ytd


def metric_tables(rows):
    output = []
    combined = f"{rows.season.min()}-{rows.season.max()}"
    for selection in ("pre_game", "actual_snaps"):
      selected = rows.loc[rows["meaningful_" + selection]]
      for label, data in [(str(s), d) for s, d in selected.groupby("season")] + [(combined, selected)]:
        for role, players in data.groupby("role"):
          for stat in PLAYER_STATS:
                actual = players[stat + "_actual"]
                median, low, high = (players[stat + suffix] for suffix in ("_median", "_p10", "_p90"))
                valid = actual.notna() & median.notna()
                output.append(dict(
                    selection=selection, season=label, role=role, stat=stat, meaningful_players=len(players),
                    projected_players=int(valid.sum()), forecast_coverage=float(valid.mean()),
                    nonzero_actuals=int(actual.ne(0).sum()),
                    median_mae=float((median[valid] - actual[valid]).abs().mean()),
                    median_bias=float((median[valid] - actual[valid]).mean()),
                    p10_p90_coverage=float(actual[valid].between(low[valid], high[valid]).mean()),
                    trailing_4_mae=float((players.loc[valid, stat + "_trailing4"] - actual[valid]).abs().mean()),
                    season_to_date_mae=float((players.loc[valid, stat + "_ytd"] - actual[valid]).abs().mean()),
                    trailing_4_bias=float((players.loc[valid, stat + "_trailing4"] - actual[valid]).mean()),
                    season_to_date_bias=float((players.loc[valid, stat + "_ytd"] - actual[valid]).mean()),
                ))
    return pd.DataFrame(output)


def evaluation_rows(actual, forecast, trailing, ytd, *, season, week, team, game_id):
    """Select only from pre-game forecasts; retain actual-snap selection as a comparator."""
    fields = ["player_id", "role", "meaningful_pre_game", "projected_snap_share", "projected_usage"]
    fields += [stat + suffix for stat in PLAYER_STATS for suffix in ("_median", "_p10", "_p90")]
    forecast = forecast.reindex(columns=fields)
    columns = ["player_id", "role", "snap_share", *dict.fromkeys(ACTUAL.values())]
    check = actual[columns].merge(forecast, on="player_id", how="outer", suffixes=("_prior", ""), validate="one_to_one")
    check["role"] = check.role.fillna(check.role_prior)
    check["meaningful_pre_game"] = check.meaningful_pre_game.astype("boolean").fillna(False).astype(bool)
    check["meaningful_actual_snaps"] = check.snap_share.fillna(0).ge(config.PLAYER_MEANINGFUL_SNAP_SHARE)
    for stat, source in ACTUAL.items():
        # Official player rows omit players with zero recorded statistics.
        check[stat + "_actual"] = check[source].fillna(0.)
        check[stat + "_trailing4"] = check.player_id.map(trailing[source]).fillna(0.)
        check[stat + "_ytd"] = check.player_id.map(ytd[source]).fillna(0.)
    check["season"], check["week"], check["team"], check["game_id"] = season, week, team, game_id
    return check.loc[check.meaningful_pre_game | check.meaningful_actual_snaps].copy()


def validate():
    start = time.perf_counter()
    data = build_history()
    efficiency = PlayerEfficiency(data)
    schedules = load_schedules()
    ratings, qbs = precompute_ratings(schedules), precompute_qb_ratings(schedules)
    _, _, predictions, pairs = build_components(schedules, ratings, qbs, season=config.CURRENT_SEASON)
    projections, failures, times = [], [], []
    fixture_map = schedules.set_index("game_id")
    for season in range(2024, config.CURRENT_SEASON + 1):
        _, pool = residual_pool(pairs, season)
        target = predictions.loc[predictions.season.eq(season)].dropna(subset=list(STATS))
        for week, weekly in target.groupby("week", sort=True):
            tick = time.perf_counter()
            trailing, ytd = baseline_values(data.history, season, week)
            for game_id, teams in weekly.groupby("game_id", sort=True):
                fixture = fixture_map.loc[game_id]
                cutoff = kickoff_time(fixture)
                game = teams.iloc[0][["game_id", "season", "week", "home_team", "away_team"]].to_dict()
                raw = simulate_game(game, teams, pool)
                for side, other in (("home", "away"), ("away", "home")):
                    team, opponent = fixture[side + "_team"], fixture[other + "_team"]
                    team_raw = raw[[c for c in raw if c.startswith(side + "_")]].rename(columns=lambda c: c.removeprefix(side + "_"))
                    qb_name = teams.loc[teams.side.eq(side), "qb_name"].iloc[0]
                    actual = data.history.loc[data.history.season.eq(season) & data.history.week.eq(week)
                                              & data.history.team.eq(team)].copy()
                    try:
                        forecast, _, _ = project_team(data, efficiency, team_raw, season=season, week=week,
                                                       team=team, opponent=opponent, qb_name=qb_name,
                                                       cutoff=cutoff, historical=True)
                    except (ValueError, RuntimeError) as exc:
                        failures.append(dict(game_id=game_id, team=team, error=str(exc)))
                        forecast = pd.DataFrame(columns=["player_id", "role"] + [
                            stat + suffix for stat in PLAYER_STATS for suffix in ("_median", "_p10", "_p90")])
                        for stat in PLAYER_STATS:
                            for suffix in ("_median", "_p10", "_p90"):
                                forecast[stat + suffix] = np.nan
                    check = evaluation_rows(actual, forecast, trailing, ytd, season=season, week=week,
                                            team=team, game_id=game_id)
                    projections.append(check)
            duration = time.perf_counter() - tick
            times.append(dict(season=int(season), week=int(week), games=weekly.game_id.nunique(), seconds=duration))
            print(f"Player validation {season} week {week}: {weekly.game_id.nunique()} games, {duration:.2f}s", flush=True)
    rows = pd.concat(projections, ignore_index=True)
    metrics = metric_tables(rows)
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    metrics.to_csv(config.PROCESSED_DIR / "player_validation.csv", index=False)
    metrics.loc[metrics.selection.eq("pre_game")].to_csv(config.PROCESSED_DIR / "player_validation_pre_game.csv", index=False)
    metrics.loc[metrics.selection.eq("actual_snaps")].to_csv(config.PROCESSED_DIR / "player_validation_actual_snaps.csv", index=False)
    comparison = []
    for year, frame in [(str(y), g) for y, g in rows.groupby("season")] + [("2024-2026", rows)]:
        before, actual = frame.meaningful_pre_game, frame.meaningful_actual_snaps
        comparison.append(dict(season=year, pre_game=int(before.sum()), actual_snaps=int(actual.sum()),
            both=int((before & actual).sum()), pre_game_only=int((before & ~actual).sum()),
            actual_snaps_only=int((~before & actual).sum())))
    pd.DataFrame(comparison).to_csv(config.PROCESSED_DIR / "player_selection_comparison.csv", index=False)
    missing_players = rows.loc[rows.pass_yards_median.isna(), ["game_id", "season", "week", "team", "player_id", "role"]]
    missing_players.to_csv(config.PROCESSED_DIR / "player_validation_missing_players.csv", index=False)
    pd.DataFrame(failures, columns=["game_id", "team", "error"]).to_csv(config.PROCESSED_DIR / "player_validation_gaps.csv", index=False)
    pd.DataFrame(times).to_csv(config.PROCESSED_DIR / "player_validation_runtime.csv", index=False)
    artifact_dir = config.PROJECT_ROOT / "generated-artifacts"
    artifact_dir.mkdir(exist_ok=True)
    rows.to_parquet(artifact_dir / "player_validation_rows.parquet", index=False)
    runtime = dict(total_seconds=time.perf_counter()-start, draws=config.SIMULATION_DRAWS,
                   missing_player_forecasts=len(missing_players),
                   team_failures=len(failures), meaningful_player_games=len(rows),
                   forecast_coverage=float(rows.pass_attempts_median.notna().mean()),
                   maximum_team_conservation_error=0, historical_injuries="strictly prior-week reports; no publication timestamps",
                   baseline_cold_start="zero when no prior games/season-to-date appearances")
    from src.qb_exit import exit_model
    from src.player_tuning import load_concentrations
    runtime["pre_game_player_games"] = int(rows.meaningful_pre_game.sum())
    runtime["actual_snap_player_games"] = int(rows.meaningful_actual_snaps.sum())
    runtime["qb_full_game_probability"] = exit_model(2024)["full_game_probability"]
    runtime["concentrations"] = load_concentrations()
    action = data.history.loc[data.history[["targets", "carries", "attempts"]].sum(axis=1).gt(0)]
    runtime["active_player_snap_match_rate"] = float(action.snap_observed.mean())
    action.loc[~action.snap_observed, ["season", "week", "team", "player_id", "player_name"]].to_csv(
        config.PROCESSED_DIR / "player_snap_match_gaps.csv", index=False)
    (config.PROCESSED_DIR / "player_validation_run.json").write_text(json.dumps(runtime, indent=2))
    print(json.dumps(runtime, indent=2))
    print(metrics.loc[metrics.season.eq("2024-2026") & metrics.nonzero_actuals.gt(0)].to_string(index=False))


if __name__ == "__main__":
    validate()
