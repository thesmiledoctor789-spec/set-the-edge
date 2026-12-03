"""Prepare a PRIVATE next-week reference with the published fitted objects.

No model fitting, database writes, locking, grading or upload/publish calls.
Large transient inputs remain in ignored generated-artifacts, not deployment.
"""
import copy
from datetime import datetime, timezone
import json
from pathlib import Path
import shutil
import threading
from unittest.mock import patch

from src import config
from src.pbp_sim.training import DIRECTORY


def prepare(week=9):
    if threading.current_thread() is not threading.main_thread():
        raise RuntimeError("Private baseline preparation is offline-only, never a live request operation")
    from src.publish_model import load_model
    from src.ratings_cache import load_schedules, precompute_ratings
    from src.qb_cache import precompute_qb_ratings
    from src.player_data import require_prior_player_week
    from src.pick_context import prior_week_errors
    from src.player_usage import build_history
    from src.availability import load_availability
    from src.player_efficiency import PlayerEfficiency
    from src.features import build_features
    from src.qb_features import load_overrides

    frozen = load_model()
    season = frozen["season"]
    schedules = load_schedules(season)
    errors = prior_week_errors(schedules.loc[schedules.season.eq(season)],season,week)
    require_prior_player_week(season,week)
    if errors:
        raise ValueError("; ".join(errors))
    private = config.PROJECT_ROOT/"generated-artifacts/pbp-private-baseline"
    private.mkdir(parents=True,exist_ok=True)
    for name in ("ratings_cache.parquet","qb_ratings_cache.parquet"):
        source = config.PROCESSED_DIR/name
        if not source.exists():
            raise ValueError(f"Missing existing as-of cache {source}")
        shutil.copy2(source,private/name)
    print("Preparing private as-of snapshots; published fitted objects retained.",flush=True)
    ratings = precompute_ratings(schedules,end_season=season,path=private/"ratings_cache.parquet")
    qbs = precompute_qb_ratings(schedules,end_season=season,path=private/"qb_ratings_cache.parquet")
    if ratings.loc[ratings.season.eq(season)&ratings.as_of_week.eq(week)].empty:
        raise ValueError("Exact next-week ratings unavailable")
    players = build_history(season)
    # Only the availability source-metadata output is redirected; raw sources
    # retain their established cache locations. No official fitted model loads.
    with patch.object(config,"PROCESSED_DIR",private):
        layer = load_availability()
    effects = copy.copy(frozen["effects"])
    effects.layer = layer
    effects.cache = dict(frozen["effects"].cache)
    efficiency = PlayerEfficiency(players,availability_layer=layer,team_predictions=effects.teams)
    efficiency.prior_cache = dict(frozen["efficiency"].prior_cache)
    efficiency.depth_prior_cache = dict(frozen["efficiency"].depth_prior_cache)
    if frozen["efficiency"].cb_effects:
        efficiency.cb_effects.cache = dict(frozen["efficiency"].cb_effects.cache)
    fixtures = schedules.loc[schedules.season.eq(season)&schedules.week.eq(week)&
                             schedules.game_type.eq("REG")].copy()
    features = build_features(fixtures,ratings,qbs,overrides=load_overrides())
    # Resolve abbreviations by the pre-week GSIS identity, never fuzzy names or
    # actual target-game starters. Preserve the public inference validator.
    for index, feature in features.iterrows():
        for side in ("home","away"):
            team = feature[side+"_team"]
            qb_id = feature[side+"_starter_qb_id"]
            roster = layer.snapshot(season,week,team,historical=False)
            match = roster.loc[roster.player_id.eq(qb_id)&roster.position.eq("QB")]
            if len(match) != 1:
                raise ValueError(f"Private baseline: cannot uniquely map pre-week QB ID for {team}")
            features.loc[index,side+"_starter_qb_name"] = match.iloc[0].player_name
    defaults = features[["game_id","home_starter_qb_name","away_starter_qb_name"]].set_index("game_id")
    bundle = {**frozen,"week":week,"fixtures":fixtures,"schedules":schedules,
        "ratings":ratings,"qbs":qbs,"players":players,"effects":effects,
        "efficiency":efficiency,"qb_defaults":defaults,"errors":[],
        "bundle_id":"private-beta-reference-"+frozen["bundle_id"]+f"-week-{week}"}
    # The exact fitted objects, not fresh fits or copied coefficients.
    assert bundle["game_models"] is frozen["game_models"]
    assert bundle["stat_models"] is frozen["stat_models"]
    assert bundle["calibration"] is frozen["calibration"]
    return bundle


def run(week=9):
    from src import simlab
    from src.pbp_sim.core import simulate
    import pandas as pd
    bundle = prepare(week)
    pack = json.loads((DIRECTORY/f"kernels_{bundle['season']}_before_week_{week:02d}.json").read_text())
    records, gaps = [], []
    for game in bundle["fixtures"].itertuples():
        inputs = simlab.default_inputs(bundle,game.game_id)
        reference = simlab.simulate(bundle,game.game_id,inputs,check_kickoff=False)
        raw = simulate(pack,game.home_team,game.away_team,sims=5000)
        for side,team in (("home",game.home_team),("away",game.away_team)):
            for stat in ("points","passing_yards","rushing_yards"):
                key = side+"_projected_score" if stat == "points" else side+"_"+stat+"_mean"
                target = reference["summary"][key]
                actual = float(raw["draws"][side+"_"+stat].mean())
                gaps.append(dict(game_id=game.game_id,team=team,stat=stat,
                    prototype_raw_mean=actual,frozen_reference_mean=target,raw_gap=actual-target,
                    simulations=5000,seconds=raw["seconds"],accepted=False))
        records.append(reference)
        print(f"Prepared private reference and prototype gaps: {game.game_id}",flush=True)
    # Keep full private reference outputs out of Git/deployment images.
    private = config.PROJECT_ROOT/"generated-artifacts/pbp-private-baseline"
    (private/f"reference_week_{week}.json").write_text(json.dumps(
        dict(generated_at=datetime.now(timezone.utc).isoformat(),results=records),allow_nan=False))
    pd.DataFrame(gaps).to_csv(DIRECTORY/f"prototype_raw_gaps_week_{week}.csv",index=False)
    return gaps


if __name__ == "__main__":
    run()
