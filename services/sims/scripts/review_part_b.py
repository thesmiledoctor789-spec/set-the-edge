"""Private News re-simulation and kit export. No production writes or locks."""
import copy
import json
import pickle
import subprocess
import types
from unittest.mock import patch
from pathlib import Path

import numpy as np

from src import simlab
from src.pbp_sim.core import simulate
from src.pbp_sim.story_thread import draft
from src.workflow_kit import prepared_package, representative, broadcast

OUT = Path("generated-artifacts/part-b/JAX_BAL")
BASELINE_REF = "3551c3297a8deec9fffc7fa35b0d9c9da85e905d"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    from src.publish_model import load_model
    b = load_model()
    archived = json.loads(Path("generated-artifacts/typical-sanity/production.json").read_text())
    baseline_inputs = copy.deepcopy(archived["stage"]["result"]["official"]["inputs"])
    from src.qb_rushing_profile import enrich_history
    b["players"].history = enrich_history(b["players"].history)
    old_players = types.ModuleType("private_previous_player_layer")
    source = subprocess.check_output(["git", "show", BASELINE_REF+":src/player_project.py"], text=True)
    exec(compile(source, "original-player-layer", "exec"), old_players.__dict__)
    with patch.multiple("src.player_project", prepare_team=old_players.prepare_team,
                        project_prepared=old_players.project_prepared, project_team=old_players.project_team):
        before = simlab.simulate(b, "2026_09_JAX_BAL", baseline_inputs, check_kickoff=False)
    inputs = copy.deepcopy(before["inputs"])
    inputs["players"] = [r for r in inputs.get("players", []) if r["player_name"] != "Bhayshul Tuten"]
    inputs["players"].append(dict(team="JAX", player_name="Bhayshul Tuten", status="in",
                                  tier="", share_multiplier=.7))
    joint = {}
    after = simlab.simulate(b, "2026_09_JAX_BAL", inputs, check_kickoff=False, joint_sink=joint)
    b["player_input_revision"] = "individual-backup-qb-rushing-v2"
    (OUT / "enriched_bundle.pickle").write_bytes(pickle.dumps(b))
    (OUT / "news_official.json").write_text(json.dumps(after, indent=2))
    package = prepared_package(b)
    original = types.ModuleType("private_previous_runtime")
    source = subprocess.check_output(["git", "show", BASELINE_REF+":src/pbp_sim/story_runtime.py"], text=True)
    exec(compile(source, "original-story-runtime", "exec"), original.__dict__)
    game = simlab.fixture(b, "2026_09_JAX_BAL")
    old_pack, _ = original.current_pack(package, game, before)
    old = simulate(old_pack, "BAL", "JAX", sims=5000, seed=1102, collect_players=True,
                   capture_qb_attempts=True)
    sink = {}
    story = representative(package, "2026_09_JAX_BAL", after, batch_sink=sink)
    story["market"] = dict(consensus_spread=after["summary"]["consensus_spread"],
                           consensus_total=after["summary"]["consensus_total"])
    posts = draft(story, manual={}, short=True, market=story["market"])
    (OUT / "story.pickle").write_bytes(pickle.dumps(story))
    (OUT / "broadcast.json").write_text(json.dumps(broadcast(story, package), allow_nan=False))
    (OUT / "thread.txt").write_text("\n\n".join(f"{i+1}. {p['text']}" for i,p in enumerate(posts)))
    (OUT / "posts.json").write_text(json.dumps(posts))
    def player(result, name):
        from src.player_usage import name_key
        matches = [p for p in result["players"] if name_key(p["player_name"]) == name_key(name)]
        if len(matches) != 1:
            raise ValueError("Player identity is missing or ambiguous: " + name)
        return matches[0]
    def projected(p):
        keys = ("designed_run_share", "scramble_rate", "rush_attempts_median",
                "rush_yards_median", "designed_yards_per_carry", "scramble_yards_per_carry",
                "carry_share", "target_share", "targets_median", "share_multiplier")
        return {k:p.get(k) for k in keys}
    def simulated(batch, name, stat):
        p = player(after, name)
        v = [v for (team,pid,role,s),v in batch["player_arrays"].items()
             if str(pid) == str(p["player_id"]) and s == stat]
        if not v:
            raise ValueError("Engine player statistic unavailable: "+name+" "+stat)
        return float(np.median(sum(v)))
    old_qb = old_pack["teams"]["BAL"]
    profile = old_qb["personnel"]["rusher"]
    old_design = sum(v for pid,v in zip(profile["ids"],profile["shares"]) if pid==old_qb["qb_id"])
    new_qb = sink["pack"]["teams"]["BAL"]
    report = dict(
        scope="Workspace News re-sim; no production workflow result, official pick, or public version changed",
        official_simmed_at=after["simmed_at"], engine_version=story["engine_version"],
        official_before={name:projected(player(before,name)) for name in ("Joe Fagnano","Derrick Henry")},
        official_after={name:projected(player(after,name)) for name in
                        ("Joe Fagnano","Derrick Henry","Bhayshul Tuten","Chris Rodriguez Jr.","LeQuint Allen")},
        engine_before=dict(designed_run_share=old_design,
                           scramble_rate=old_qb["strength"]["scramble_rate"],
                           fagnano_carries_median=simulated(old,"Joe Fagnano","carries"),
                           fagnano_yards_median=simulated(old,"Joe Fagnano","rushing_yards"),
                           henry_carries_median=simulated(old,"Derrick Henry","carries")),
        engine_after=dict(**new_qb["qb_rushing_profile"],
                          fagnano_carries_median=simulated(sink["batch"],"Joe Fagnano","carries"),
                          fagnano_yards_median=simulated(sink["batch"],"Joe Fagnano","rushing_yards"),
                          henry_carries_median=simulated(sink["batch"],"Derrick Henry","carries")),
        selection=story["selection"], typical_final=story["team_stats"],
        news_inputs=inputs)
    (OUT / "report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
