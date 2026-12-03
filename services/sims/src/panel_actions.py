"""Explicit user actions; existing pipeline functions own all numerical logic."""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

from src import config
from src.data_loader import DataUnavailableError
from src.player_availability import load_player_overrides
from src.player_usage import name_key
from src.prediction_log import log_lock
from src.qb_features import load_overrides


def override_path(kind):
    if kind not in ("qb", "player"):
        raise ValueError("Override kind must be qb or player.")
    return config.QB_OVERRIDES_PATH if kind == "qb" else config.PLAYER_OVERRIDES_PATH


def read_overrides(kind):
    from src import simlab_store as store
    if store.enabled():
        return store.overrides(kind)
    path = override_path(kind)
    # The loader validates existing content; UI sees only persisted columns.
    (load_overrides if kind == "qb" else load_player_overrides)(path)
    return pd.read_csv(path, keep_default_na=False)


def validate_period(season, week):
    if int(season) != season or int(week) != week or not 2017 <= season <= config.CURRENT_SEASON or not 1 <= week <= 18:
        raise ValueError("Select an integer regular-season week 1–18 and a cached season through the current season.")


def roster(season, week, team, qb_only=False):
    validate_period(season, week)
    team = config.TEAM_ALIASES.get(str(team).upper(), str(team).upper())
    if team not in config.TEAMS:
        raise ValueError("Unknown team.")
    path = config.RAW_DIR / f"weekly_rosters_{season}.parquet"
    if not path.exists():
        raise DataUnavailableError("Cached roster unavailable; refresh player data explicitly.")
    data = pd.read_parquet(path)
    data = data.loc[data.week.le(week) & data.game_type.eq("REG")].copy()
    data["team"] = data.team.replace(config.TEAM_ALIASES)
    # Latest known team assignment first, then filter team: avoid stale transfers.
    data = data.sort_values("week").drop_duplicates("gsis_id", keep="last")
    data = data.loc[data.team.eq(team)]
    if qb_only:
        data = data.loc[data.position.eq("QB")]
    return data[["full_name", "position"]].drop_duplicates().sort_values("full_name").reset_index(drop=True)


def clear_model_caches():
    # Changes in overrides must not reuse a prior input object in a long-lived web process.
    from src.availability import load_availability
    from src.availability_effects import load_effects
    load_availability.cache_clear()
    load_effects.cache_clear()


def save_override(kind, season, week, team, player_name, status="in", tier="",
                  share_multiplier=1., delete=False):
    validate_period(season, week)
    team = config.TEAM_ALIASES.get(str(team).strip().upper(), str(team).strip().upper())
    path = override_path(kind)
    if status not in ("in", "out") or tier not in ("", "elite", "starter", "backup"):
        raise ValueError("Invalid status or tier.")
    multiplier = float(share_multiplier)
    if not np.isfinite(multiplier) or multiplier < 0:
        raise ValueError("Share multiplier must be finite and nonnegative.")
    column = "qb_name" if kind == "qb" else "player_name"
    from src import simlab_store as store
    if store.enabled():
        people = roster(season, week, team, qb_only=kind == "qb")
        matches = people.loc[people.full_name.map(name_key).eq(name_key(player_name))]
        if not delete and len(matches) != 1:
            raise ValueError("Choose a unique real player from this team's as-of roster")
        row = dict(season=season, week=week, team=team, **{column: player_name})
        if kind == "player":
            row.update(status=status, tier=tier, share_multiplier=multiplier)
        store.save_override(kind, row, delete=delete)
        clear_model_caches()
        return
    with log_lock(config.PROCESSED_DIR / "control_panel_action"), log_lock(path):
        frame = read_overrides(kind)
        mask = frame.season.eq(season) & frame.week.eq(week) & frame.team.eq(team)
        if kind == "player":
            mask &= frame.player_name.map(name_key).eq(name_key(player_name))
        if delete:
            if not mask.any():
                raise ValueError("Override no longer exists; refresh before deleting.")
            frame = frame.loc[~mask]
        else:
            people = roster(season, week, team, qb_only=kind == "qb")
            matches = people.loc[people.full_name.map(name_key).eq(name_key(player_name))]
            if len(matches) != 1:
                raise ValueError("Choose a unique real player from this team's as-of roster.")
            row = dict(season=season, week=week, team=team, **{column: matches.iloc[0].full_name})
            if kind == "player":
                row.update(status=status, tier=tier, share_multiplier=multiplier)
            frame = pd.concat([frame.loc[~mask], pd.DataFrame([row])], ignore_index=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", dir=path.parent,
                                             delete=False) as stream:
                temporary = Path(stream.name)
                frame.to_csv(stream, index=False)
                stream.flush()
                os.fsync(stream.fileno())
            (load_overrides if kind == "qb" else load_player_overrides)(temporary)
            os.replace(temporary, path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    clear_model_caches()


def lock_review(season, week, games=None, window=None):
    from src.control_panel import fingerprint
    from src.pick_context import load_week, prior_week_errors, prepare_projections, provisional_assumptions
    from src.picks import (load_review_holds, read_picks, select_lock_games,
                           validate_official_week, qb_confirmation_token)
    validate_official_week(season, week)
    schedules, all_games = load_week(season, week)
    selectors = ",".join(games) if isinstance(games, (list, tuple)) else games
    selected = select_lock_games(all_games, read_picks(), selectors=selectors, window=window)
    warnings = []
    held = load_review_holds(season, week, load_overrides())
    held_games = selected.loc[selected.home_team.isin(held) | selected.away_team.isin(held)]
    if not held_games.empty:
        warnings.append("QB review holds: " + ", ".join(held_games.game_id))
        if not selectors:
            # Exactly the existing default/window behavior: held games remain unlocked.
            selected = selected.loc[~selected.game_id.isin(held_games.game_id)]
    errors = prior_week_errors(schedules, season, week)
    warnings += errors
    if selected.empty:
        warnings.append("No unlocked, unstarted, unheld games match this wave.")
        assumptions = pd.DataFrame()
    elif errors or (selectors and not held_games.empty):
        assumptions = provisional_assumptions(selected, schedules, season, week)
    else:
        _, assumptions = prepare_projections(selected, season, week)
    ready = not selected.empty and not errors and not (selectors and not held_games.empty)
    return dict(assumptions=assumptions, warnings=warnings,
                token=qb_confirmation_token(assumptions) if not assumptions.empty else "",
                fingerprint=fingerprint(), game_ids=list(selected.game_id), ready=ready,
                selectors=selectors, window=window)


def execute_lock(season, week, review):
    from src.control_panel import fingerprint
    if not review.get("ready") or not review.get("game_ids"):
        raise ValueError("Review is not lock-ready.")
    if fingerprint() != review["fingerprint"]:
        raise ValueError("Overrides/config changed since review. Review the wave again.")
    # Always pin execution to exactly the displayed games. CLI repeats source,
    # QB token, kickoff, hold and immutable/concurrent-lock checks before a pull.
    command = [sys.executable, "-m", "src.lock_picks", "--season", str(season),
               "--week", str(week), "--games", ",".join(review["game_ids"]),
               "--confirm-qbs", review["token"]]
    # Share the override edit guard with run_game; no cross-session partial updates.
    with log_lock(config.PROCESSED_DIR / "control_panel_action"):
        if fingerprint() != review["fingerprint"]:
            raise ValueError("Inputs changed; review again.")
        result = subprocess.run(command, cwd=config.PROJECT_ROOT, capture_output=True,
                                text=True, timeout=900)
    output = result.stdout + result.stderr
    if result.returncode:
        raise ValueError(output)
    return output


def run_game(season, week, game_id):
    from src.control_panel import PANEL_DIR, fingerprint, game_detail
    from src.odds import utc_now
    from src.pick_context import load_week, prior_week_errors, prepare_projections
    from src.player_data import require_prior_player_week
    from src.prediction_log import kickoff_time
    validate_period(season, week)
    with log_lock(config.PROCESSED_DIR / "control_panel_action"):
        before_detail = game_detail(season, week, game_id)
        override_bytes = [p.read_bytes() for p in (config.QB_OVERRIDES_PATH, config.PLAYER_OVERRIDES_PATH)]
        schedules, games = load_week(season, week)
        selected = games.loc[games.game_id.eq(game_id)].copy()
        if len(selected) != 1:
            raise ValueError("Game not in selected week.")
        game = selected.iloc[0]
        if (kickoff_time(game) is None or kickoff_time(game) <= utc_now()
                or pd.notna(game.home_score) or pd.notna(game.away_score)):
            raise ValueError("Re-run is only available for unstarted games.")
        errors = prior_week_errors(schedules, season, week)
        if errors:
            raise DataUnavailableError("; ".join(errors))
        require_prior_player_week(season, week, refresh_current=True)
        from src.data_loader import PLAYER_DATASETS, load_dataset
        for dataset in (*PLAYER_DATASETS, "snap_counts"):
            load_dataset(dataset, season, refresh_current=True)
        clear_model_caches()
        # Refreshes during preparation may publish newer source files; capture
        # the stable input identity only once all explicit refreshes are done.
        projections, _ = prepare_projections(selected, season, week)
        from src.ratings_cache import load_schedules, precompute_ratings
        from src.qb_cache import precompute_qb_ratings
        from src.team_stats import build_components, paired_residuals, STATS
        from src.availability_effects import load_effects
        from src.simulate import simulate_upcoming
        from src.player_usage import build_history
        from src.player_efficiency import PlayerEfficiency
        from src.player_project import project_team
        schedules_all = load_schedules(season)
        ratings = precompute_ratings(schedules_all, end_season=season)
        qbs = precompute_qb_ratings(schedules_all, end_season=season)
        features, _, history, _ = build_components(schedules_all, ratings, qbs, season=season)
        effects = load_effects()
        _, adjusted_history = effects.apply_components(effects.games.copy(), history.copy())
        pairs = paired_residuals(adjusted_history)
        folder = PANEL_DIR / str(season) / str(week) / game_id
        folder.mkdir(parents=True, exist_ok=True)
        data = build_history(season)
        version = fingerprint()
        summary, draws = simulate_upcoming(selected, ratings, qbs, features, history, pairs,
            season, week, config.SIMULATION_DRAWS, config.SIMULATION_SEED, projections,
            counterfactual_path=folder / "counterfactual.parquet")
        if summary.empty:
            raise ValueError("No future game could be simulated.")
        efficiency = PlayerEfficiency(data, availability_layer=effects.layer, team_predictions=effects.teams)
        overrides = load_player_overrides()
        players, availability_rows, adjustments = [], [], []
        for side, other in (("home", "away"), ("away", "home")):
            team, opponent = game[side + "_team"], game[other + "_team"]
            team_draws = draws[[side + "_" + stat for stat in STATS]].rename(columns=lambda c: c.removeprefix(side + "_"))
            result, _, _ = project_team(data, efficiency, team_draws, season=season, week=week,
                team=team, opponent=opponent, qb_name=summary.iloc[0][side + "_qb_name"],
                cutoff=min(kickoff_time(game), utc_now()), overrides=overrides, phase8=True)
            result["game_id"], result["season"], result["week"], result["team"] = game_id, season, week, team
            players.append(result)
            snapshot = effects.layer.snapshot(season, week, team, historical=False, overrides=overrides)
            snapshot["team"] = team
            availability_rows.append(snapshot)
            f = pd.DataFrame([effects.team_features(season, week, team, opponent, historical=False, overrides=overrides)])
            deltas = {stat: float(effects.model(season, stat).predict(f)[0]) for stat in STATS}
            projected = projections.iloc[0]
            deltas["reconciled_score"] = projected["projected_" + side + "_score"] - projected["baseline_projected_" + side + "_score"]
            adjustments.append(dict(team=team, **deltas))
        if fingerprint() != version or override_bytes != [
                p.read_bytes() for p in (config.QB_OVERRIDES_PATH, config.PLAYER_OVERRIDES_PATH)]:
            raise ValueError("Overrides changed during the run; results not published. Re-run with current inputs.")
        outputs = dict(summary=summary, draws=draws, players=pd.concat(players, ignore_index=True),
                       availability=pd.concat(availability_rows, ignore_index=True), adjustments=pd.DataFrame(adjustments))
        # Publish metadata last. Read paths refuse snapshots whose files are incomplete.
        from uuid import uuid4
        storage = uuid4().hex
        generation = folder / storage
        generation.mkdir()
        for key, frame in outputs.items():
            frame.to_parquet(generation / f"{key}.parquet", index=False)
        meta = dict(season=season, week=week, game_id=game_id, fingerprint=version,
                    run_timestamp=utc_now().isoformat(), draws=config.SIMULATION_DRAWS, storage=storage)
        temporary = folder / "metadata.tmp.json"
        temporary.write_text(json.dumps(meta))
        os.replace(temporary, folder / "metadata.json")
        def comparison(detail):
            saved_summary = detail.get("summary", pd.DataFrame())
            return dict(spread=float(saved_summary.iloc[0].projected_margin) if not saved_summary.empty else np.nan,
                        total=float(saved_summary.iloc[0].projected_total) if not saved_summary.empty else np.nan,
                        players=detail.get("players", pd.DataFrame()))
        return dict(before=comparison(before_detail), after=comparison(outputs))
