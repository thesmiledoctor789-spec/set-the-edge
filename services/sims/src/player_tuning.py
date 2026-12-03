"""Role-dispersion tuning on 2022–2023 only; never selects on the holdout."""

import hashlib
import json
import time

import numpy as np
import pandas as pd

from src import config
from src.data_loader import DataUnavailableError
from src.player_efficiency import PlayerEfficiency
from src.player_project import prepare_team, project_prepared
from src.player_usage import ROLE_DEFAULTS, build_history
from src.player_validate import ACTUAL, baseline_values, evaluation_rows, metric_tables
from src.prediction_log import kickoff_time
from src.qb_cache import precompute_qb_ratings
from src.qb_exit import exit_model
from src.ratings_cache import load_schedules, precompute_ratings
from src.simulation import residual_pool, simulate_game
from src.team_stats import STATS, build_components

PATH = config.PROCESSED_DIR / "player_dispersion.json"


def signature():
    values = [config.PLAYER_HALF_LIFE_WEEKS, config.PLAYER_PRIOR_GAMES,
        config.PLAYER_EFFICIENCY_PRIOR_ATTEMPTS, config.PLAYER_MEANINGFUL_SNAP_SHARE,
        config.PLAYER_COMMITTEE_SHARE_GAP, config.PLAYER_COMMITTEE_MIN_COMBINED_SHARE,
        config.PLAYER_MIN_PROJECTED_USAGE, config.PLAYER_QB_FULL_GAME_PROBABILITY,
        config.MARGIN_RECENCY_HALF_LIFE_SEASONS, "depth-priors-qb-exit-generalized-dirichlet"]
    return hashlib.sha256(json.dumps(values).encode()).hexdigest()


def load_concentrations():
    if not PATH.exists():
        raise DataUnavailableError("Run python -m src.player_tuning before issuing player forecasts.")
    model = json.loads(PATH.read_text())
    if model.get("signature") != signature() or model.get("training_seasons") != [2022, 2023]:
        raise DataUnavailableError("Player dispersion calibration is stale or has an invalid training cutoff.")
    return model["concentrations"]


def objective_stat(role):
    # QB passing yardage inherits team dispersion; its Dirichlet knob governs
    # rushing only, so do not pretend to calibrate QB passing with this knob.
    return "rush_yards" if role == "QB" or role.startswith("RB") else "receiving_yards"


def tune():
    started = time.perf_counter()
    data = build_history()
    efficiency = PlayerEfficiency(data)
    schedules = load_schedules()
    ratings, qbs = precompute_ratings(schedules), precompute_qb_ratings(schedules)
    _, _, predictions, pairs = build_components(schedules, ratings, qbs, season=2023)
    fixtures = schedules.set_index("game_id")
    records, contexts, failures = [], [], []
    roles = tuple(ROLE_DEFAULTS)
    for season in (2022, 2023):
        _, pool = residual_pool(pairs, season)
        target = predictions.loc[predictions.season.eq(season)].dropna(subset=list(STATS))
        for week, weekly in target.groupby("week", sort=True):
            trailing, ytd = baseline_values(data.history, season, week)
            for game_id, teams in weekly.groupby("game_id", sort=True):
                fixture = fixtures.loc[game_id]
                game = teams.iloc[0][["game_id", "season", "week", "home_team", "away_team"]].to_dict()
                raw = simulate_game(game, teams, pool, draws=config.PLAYER_TUNING_DRAWS)
                for side, other in (("home", "away"), ("away", "home")):
                    team, opponent = fixture[side + "_team"], fixture[other + "_team"]
                    arguments = dict(season=season, week=week, team=team, opponent=opponent)
                    qb = teams.loc[teams.side.eq(side), "qb_name"].iloc[0]
                    actual = data.history.loc[data.history.season.eq(season) & data.history.week.eq(week) & data.history.team.eq(team)]
                    team_raw = raw[[c for c in raw if c.startswith(side + "_")]].rename(columns=lambda c: c.removeprefix(side + "_"))
                    try:
                        players, _, fallback = prepare_team(data, efficiency, **arguments, qb_name=qb,
                                                            cutoff=kickoff_time(fixture), historical=True)
                        context = (players, team_raw, actual, trailing, ytd, arguments, game_id, fallback)
                        for concentration in config.PLAYER_CONCENTRATION_GRID:
                            forecast, _ = project_prepared(players, team_raw, **arguments, fallback=fallback,
                                                            concentrations=dict.fromkeys(roles, concentration))
                            check = evaluation_rows(actual, forecast, trailing, ytd,
                                season=season, week=week, team=team, game_id=game_id)
                            check["concentration"] = concentration
                            records.append(check)
                        contexts.append(context)
                    except (ValueError, RuntimeError) as exc:
                        failures.append(dict(season=season, week=week, game_id=game_id, team=team, error=str(exc)))
            print(f"Dispersion tuning {season} week {week}: {weekly.game_id.nunique()} games", flush=True)
    rows = pd.concat(records, ignore_index=True)
    candidates = []
    for concentration, group in rows.groupby("concentration"):
        table = metric_tables(group)
        table["concentration"] = concentration
        candidates.append(table)
    candidates = pd.concat(candidates, ignore_index=True)
    selected, choices = {}, []
    for role in roles:
        target = candidates.loc[candidates.selection.eq("pre_game") & candidates.season.eq("2022-2023")
            & candidates.role.eq(role) & candidates.stat.eq(objective_stat(role))].copy()
        if target.empty or target.projected_players.max() < 30:
            raise DataUnavailableError(f"Insufficient 2022–2023 pre-game tuning observations for {role}.")
        target["distance_to_80"] = (target.p10_p90_coverage - .8).abs()
        winner = target.sort_values(["distance_to_80", "concentration"], ascending=[True, False]).iloc[0]
        selected[role] = float(winner.concentration)
        choices.append(winner.to_dict())
    joint = []
    for players, raw, actual, trailing, ytd, args, game_id, fallback in contexts:
        forecast, _ = project_prepared(players, raw, **args, fallback=fallback, concentrations=selected)
        joint.append(evaluation_rows(actual, forecast, trailing, ytd,
            season=args["season"], week=args["week"], team=args["team"], game_id=game_id))
    confirmation = metric_tables(pd.concat(joint, ignore_index=True))
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    candidates.to_csv(config.PROCESSED_DIR / "player_dispersion_candidates.csv", index=False)
    pd.DataFrame(choices).to_csv(config.PROCESSED_DIR / "player_dispersion_choices.csv", index=False)
    confirmation.to_csv(config.PROCESSED_DIR / "player_dispersion_training_validation.csv", index=False)
    pd.DataFrame(failures, columns=["season", "week", "game_id", "team", "error"]).to_csv(
        config.PROCESSED_DIR / "player_dispersion_gaps.csv", index=False)
    model = dict(signature=signature(), training_seasons=[2022, 2023], concentrations=selected,
        tuning_draws=config.PLAYER_TUNING_DRAWS, grid=list(config.PLAYER_CONCENTRATION_GRID),
        runtime_seconds=time.perf_counter()-started, team_failures=len(failures),
        selection="pre-game projected snap share and expected opportunities",
        objective="role-specific yardage coverage closest to 80%; QB objective is rushing, not passing",
        method="marginal grid followed by joint training-only confirmation; no holdout tuning")
    PATH.write_text(json.dumps(model, indent=2))
    exit_model(2024)
    print(json.dumps(model, indent=2))


if __name__ == "__main__":
    tune()
