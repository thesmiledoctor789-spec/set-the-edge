"""Reproduce Phase 8 diagnoses and identical-cohort before/after validation."""

import json
import time

import numpy as np
import pandas as pd

from src import config
from src.availability import load_availability
from src.availability_effects import AvailabilityEffects
from src.player_efficiency import PlayerEfficiency
from src.player_project import project_team
from src.player_usage import build_history
from src.player_validate import baseline_values, evaluation_rows, metric_tables
from src.prediction_log import kickoff_time
from src.qb_bias import actual_starters, fit_start_training
from src.ratings_cache import load_schedules, precompute_ratings
from src.qb_cache import precompute_qb_ratings
from src.simulation import residual_pool, simulate_game, summarize, validation_tables
from src.team_stats import STATS, build_components, paired_residuals
from src.model_version import model_version


def validate():
    started = time.perf_counter()
    out, artifacts = config.PROCESSED_DIR, config.PROJECT_ROOT/"generated-artifacts"
    artifacts.mkdir(exist_ok=True)
    original = pd.read_parquet(artifacts/"player_validation_rows.parquet")
    schedules = load_schedules()
    # Cache is a local speed aid, never a source of silently missing forecasts.
    if (artifacts/"phase8_base_teams.parquet").exists():
        teams = pd.read_parquet(artifacts/"phase8_base_teams.parquet")
        games = pd.read_parquet(artifacts/"phase8_base_games.parquet")
    else:
        _, games, teams, _ = build_components(schedules, precompute_ratings(schedules),
            precompute_qb_ratings(schedules), season=config.CURRENT_SEASON, include_availability=False)
    data = build_history()
    efficiency_off = PlayerEfficiency(data)
    if not (out/"qb_start_training.csv").exists():
        fit_start_training(data, efficiency_off, teams, schedules)
    else:
        fit = pd.read_csv(out/"qb_start_training.csv")
        complete = pd.MultiIndex.from_frame(teams.dropna(subset=["passing_yards"])[["game_id", "team"]])
        fit = fit.loc[pd.MultiIndex.from_frame(fit[["game_id", "team"]]).isin(complete)]
        fit.to_csv(out/"qb_start_training.csv", index=False)
    qb = data.history.loc[data.history.position.eq("QB")]
    qb.groupby("season")[["scrambles", "scramble_yards", "designed_runs", "kneels",
                           "non_scramble_yards"]].sum().to_csv(out/"qb_rushing_priors.csv")
    layer = load_availability()
    effects = AvailabilityEffects(teams, games, layer)
    print("Applying strictly prior-season missing-unit effects...", flush=True)
    adjusted_games, adjusted = effects.apply_components(games, teams)
    pd.DataFrame(effects.coefficients).to_csv(out/"phase8_unit_effects.csv", index=False)
    layer.table().to_csv(out/"phase8_unit_indices.csv", index=False)
    efficiency_on = PlayerEfficiency(data, availability_layer=layer, team_predictions=teams)
    labels = actual_starters().set_index(["game_id", "team"]).actual_starter_id
    before_pairs, after_pairs = paired_residuals(teams), paired_residuals(adjusted)
    fixture = schedules.set_index("game_id")
    summaries, off_rows, on_rows, failures, diagnosis, weeks = [], [], [], [], [], []
    source_audit = qb.loc[qb.season.ge(2024), ["season", "week", "team", "player_id", "carries",
        "scrambles", "designed_runs", "kneels", "dropbacks", "attempts"]].copy()
    source_audit["rush_count_difference"] = source_audit.carries-source_audit.scrambles-source_audit.designed_runs-source_audit.kneels
    source_audit.to_csv(out/"phase8_scramble_grading_audit.csv", index=False)
    for season in range(2023, config.CURRENT_SEASON+1):
        _, pool_b = residual_pool(before_pairs, season)
        _, pool_a = residual_pool(after_pairs, season)
        target = teams.loc[teams.season.eq(season)].dropna(subset=list(STATS))
        for week, weekly in target.groupby("week", sort=True):
            tick = time.perf_counter()
            trailing, ytd = baseline_values(data.history, season, week)
            for game_id, baseline in weekly.groupby("game_id", sort=True):
                after = adjusted.loc[adjusted.game_id.eq(game_id)]
                game = baseline.iloc[0][["game_id", "season", "week", "home_team", "away_team"]].to_dict()
                raw_b, raw_a = simulate_game(game, baseline, pool_b), simulate_game(game, after, pool_a)
                for case, pred, raw in (("before", baseline, raw_b), ("after", after, raw_a)):
                    summary = summarize(game, pred, raw)
                    summary["case"] = case
                    summaries.append(summary)
                if season < 2024:
                    continue
                for side, opposite in (("home", "away"), ("away", "home")):
                    team, opponent = game[side+"_team"], game[opposite+"_team"]
                    raw = raw_a[[c for c in raw_a if c.startswith(side+"_")]].rename(columns=lambda c:c.removeprefix(side+"_"))
                    actual = data.history.loc[data.history.season.eq(season) & data.history.week.eq(week) & data.history.team.eq(team)]
                    args = dict(season=season, week=week, team=team, opponent=opponent,
                        qb_name=baseline.loc[baseline.side.eq(side), "qb_name"].iloc[0],
                        cutoff=kickoff_time(fixture.loc[game_id]), historical=True, phase8=True)
                    try:
                        off, _, _ = project_team(data, efficiency_off, raw, **args)
                        on, _, _ = project_team(data, efficiency_on, raw, **args)
                    except (RuntimeError, ValueError) as exc:
                        failures.append(dict(game_id=game_id, team=team, error=str(exc)))
                        raise RuntimeError(f"Phase 8 comparison stopped rather than dropping {game_id}/{team}: {exc}") from exc
                    # Freeze the population before looking at ON outcomes.
                    on["meaningful_pre_game"] = on.player_id.map(off.set_index("player_id").meaningful_pre_game).fillna(False)
                    for predictions, collection in ((off, off_rows), (on, on_rows)):
                        collection.append(evaluation_rows(actual, predictions, trailing, ytd,
                            season=season, week=week, team=team, game_id=game_id))
                    old = original.loc[original.game_id.eq(game_id) & original.team.eq(team)
                        & original.role.eq("QB") & original.meaningful_pre_game]
                    if len(old) != 1:
                        raise AssertionError(f"Expected one frozen pre-game QB: {game_id}/{team}")
                    old = old.iloc[0]
                    new = on.set_index("player_id").loc[old.player_id]
                    team_yards = raw_b[side+"_passing_yards"]
                    actual_team = float(baseline.loc[baseline.side.eq(side), "passing_yards"].iloc[0])
                    actual_qb = float(old.pass_yards_actual)
                    diagnosis.append(dict(season=season, week=week, game_id=game_id, team=team,
                        player_id=old.player_id, projected_starter_did_not_start=old.player_id != labels.loc[(game_id,team)],
                        team_passing_median=float(team_yards.median()), team_passing_actual=actual_team,
                        team_median_bias=float(team_yards.median()-actual_team),
                        no_exit_qb_median=float(team_yards.median()),
                        early_exit_median_effect=float(old.pass_yards_median-team_yards.median()),
                        other_passers_actual_yards=actual_team-actual_qb,
                        phase7_qb_median=old.pass_yards_median, actual_qb_yards=actual_qb,
                        phase7_qb_bias=old.pass_yards_median-actual_qb,
                        phase8_qb_median=new.pass_yards_median,
                        phase8_qb_bias=new.pass_yards_median-actual_qb,
                        phase8_start_probability=new.qb_start_probability,
                        no_exit_coverage=bool(team_yards.quantile(.1) <= actual_qb <= team_yards.quantile(.9))))
            seconds = time.perf_counter()-tick
            weeks.append(dict(season=season, week=int(week), games=weekly.game_id.nunique(), seconds=seconds))
            print(f"Phase 8 {season} week {week}: {weekly.game_id.nunique()} games, {seconds:.2f}s", flush=True)
    from src.phase8_reporting import freeze_primary_qbs, write_tables
    off = freeze_primary_qbs(pd.concat(off_rows, ignore_index=True), original)
    on = freeze_primary_qbs(pd.concat(on_rows, ignore_index=True), original)
    tables = []
    for case, rows in (("phase7_before", original), ("phase8_CB_off", off), ("phase8_CB_on", on)):
        table = metric_tables(rows)
        table["case"] = case
        if case == "phase8_CB_off":
            table = table.loc[table.role.ne("QB")]
        tables.append(table)
    player_metrics = pd.concat(tables, ignore_index=True)
    write_tables(player_metrics)
    on.to_parquet(artifacts/"phase8_player_rows.parquet", index=False)
    summary = pd.DataFrame(summaries)
    summary.to_csv(out/"phase8_team_games_before_after.csv", index=False)
    metrics = []
    for case, frame in summary.groupby("case"):
        stats, _ = validation_tables(frame)
        stats["case"] = case
        metrics.append(stats)
        for season, group in [(str(y), g) for y,g in frame.groupby("season")] + [("2023-2026_holdout", frame)]:
            for stat, actual in (("margin", group.home_points_actual-group.away_points_actual),
                                 ("total", group.home_points_actual+group.away_points_actual)):
                values = group["projected_"+stat]
                metrics.append(pd.DataFrame([dict(case=case, season=season, team_stat=stat,
                    team_games=len(group), median_mae=(values-actual).abs().mean(),
                    mean_bias=(values-actual).mean())]))
    pd.concat(metrics, ignore_index=True).to_csv(out/"phase8_team_before_after.csv", index=False)
    diagnosis = pd.DataFrame(diagnosis)
    diagnosis.to_csv(out/"phase8_qb_diagnosis_games.csv", index=False)
    decomposition = []
    for label, f in [("all", diagnosis), ("projected starter started", diagnosis.loc[~diagnosis.projected_starter_did_not_start]),
                     ("projected starter did not start", diagnosis.loc[diagnosis.projected_starter_did_not_start])]:
        decomposition.append(dict(cohort=label, team_games=len(f), team_passing_bias=f.team_median_bias.mean(),
            early_exit_effect=f.early_exit_median_effect.mean(), actual_yards_by_other_passers=f.other_passers_actual_yards.mean(),
            total_phase7_qb_bias=f.phase7_qb_bias.mean(), phase8_qb_bias=f.phase8_qb_bias.mean(),
            no_exit_mae=(f.no_exit_qb_median-f.actual_qb_yards).abs().mean(),
            phase7_mae=(f.phase7_qb_median-f.actual_qb_yards).abs().mean(),
            phase8_mae=(f.phase8_qb_median-f.actual_qb_yards).abs().mean(),
            no_exit_coverage=f.no_exit_coverage.mean()))
    pd.DataFrame(decomposition).to_csv(out/"phase8_qb_bias_decomposition.csv", index=False)
    pd.DataFrame(efficiency_on.cb_effects.coefficients).to_csv(out/"phase8_CB_role_effects.csv", index=False)
    pd.DataFrame(weeks).to_csv(out/"phase8_runtime.csv", index=False)
    status = dict(model_version=model_version(), seconds=time.perf_counter()-started, draws=config.SIMULATION_DRAWS,
        team_games=summary.loc[summary.case.eq("after")].shape[0]*2, team_failures=len(failures),
        conservation_error=0, historical_availability="user-authorized zero-snap proxy; not archived inactive announcements",
        quality_source=layer.quality_source,
        qb_start_fit="prior seasons, capped at 2023; never actual heldout starter identity as input",
        primary_QB_comparison="frozen Phase 7 pre-game QB identities; new mixture-meaningful backups are not added",
        effects_fit="strictly prior-season OOF residual augmentation; no holdout hyperparameter selection",
        SE="game-clustered ridge sandwich standard errors, descriptive not causal",
        dispersion="Phase 7 2022–2023 frozen vector retained; two-part QB rushing no longer uses its old share-dispersion knob")
    (out/"phase8_run.json").write_text(json.dumps(status, indent=2))
    print(json.dumps(status, indent=2), flush=True)


if __name__ == "__main__":
    validate()
