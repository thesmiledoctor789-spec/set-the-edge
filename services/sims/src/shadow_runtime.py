"""Frozen raw inference adapter. No anchoring, replay tracing, fitting or targets."""
import copy
import json
import pickle
from pathlib import Path

import pandas as pd
from src import simlab
from src.pbp_sim.phase11b import parameters

SIMS = 10_000
SEED = 1209


def run(bundle, game_id, official, market):
    from src.workflow_assets import ensure_runtime
    from src.workflow_weekly import refresh_private_context
    from src.pbp_sim.context_sources import profiles
    from src.pbp_sim.personnel import history, profiles as personnel_profiles
    from src.pbp_sim.context_policy import policies
    from src.pbp_sim.story_runtime import current_pack
    from src.pbp_sim.core import simulate
    from src.shadow_picks import build
    ensure_runtime()
    _, manifest = parameters()
    root = Path("generated-artifacts/workflow-resources")
    package = pickle.loads((root/"package.pickle").read_bytes())
    package["bundle"] = bundle
    package["kernel"] = json.loads((root/"kernel.json").read_text())
    refresh_private_context(bundle)
    package["context"] = profiles(bundle["season"], bundle["week"])
    package["personnel"], _ = personnel_profiles(history(), bundle["season"], bundle["week"])
    path = Path(f"data/processed/engine_audit/season_{bundle['season']}_before_week_{bundle['week']:02d}/coverage_profiles_2026.csv")
    coverage = pd.read_csv(path).set_index("team")
    for fitted in package["coverage"].values():
        for team, row in coverage.iterrows():
            for cov in ("man", "zone"):
                fitted["mix"].loc[team, cov] = row["blended_2026_"+cov+"_rate"]
            fitted["mix"].loc[team, "other"] = 1-sum(fitted["mix"].loc[team, ["man", "zone"]])
    policy = policies(bundle["season"], bundle["week"])
    for team in package["kernel"]["teams"]:
        if team in policy:
            package["kernel"]["teams"][team]["policy_context"] = policy[team]
    game = simlab.fixture(bundle, game_id)
    pack, warnings = current_pack(package, game, official)
    # current_pack supplies ratings/personnel, not an anchored score target.
    batch = simulate(copy.deepcopy(pack), game.home_team, game.away_team,
                     sims=SIMS, seed=SEED, collect_players=True, capture_touchdowns=True, capture_td_order=True)
    from src.pbp_sim.release import engine_version
    result = build(batch, official, market, game.home_team, game.away_team,
                   engine_version(), seed=SEED)
    # Recreate the exact deterministic official allocation only to observe
    # existing TD/count draws. Nothing is saved to official history or locks.
    official_props = {}
    rerun = simlab.simulate(bundle, game_id, copy.deepcopy(official["inputs"]),
                           check_kickoff=False, shadow_sink=official_props)
    from src.workflow_kit import _same_forecast
    from src.simlab_leans import empirical
    _same_forecast(official, rerun)
    result["official_players"] = {pid: {stat: empirical(values) for stat, values in stats.items()}
                                  for pid, stats in official_props.items()}
    result["warnings"] = warnings
    result["official_player_version"] = official.get("player_model_version", official["model_version"])
    result["seconds"] = batch["seconds"]
    import hashlib
    result["engine_code_sha256"] = hashlib.sha256(Path("src/pbp_sim/core.py").read_bytes()).hexdigest()
    if official.get("td_scorers"):
        from src.td_scorers import ordered_probabilities
        result["td_scorers"] = ordered_probabilities(official,batch["td_order"],
            game.home_team,game.away_team,engine_version())
    return result
