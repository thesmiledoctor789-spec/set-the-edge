"""Local instrumentation sample only; not a selected or published post kit."""
import copy
import json
import pickle
from pathlib import Path

import numpy as np
from pandas.testing import assert_frame_equal

from scripts.broadcast_stats import add_running_stats, drive_summaries
from scripts.prepare_broadcast import finite_json
from src.pbp_sim.core import simulate
from src.pbp_sim.phase11b import FROZEN, parameters
from src.pbp_sim.replay_wp import replay_probabilities


def main():
    root = Path("generated-artifacts/replay-improvements")
    root.mkdir(parents=True, exist_ok=True)
    pack = json.loads((FROZEN/"inputs/kernels_2026_before_week_09_SF_LV.json").read_text())
    pack["flow_parameters"] = parameters()[0]
    pack["decision_policy_version"] = 2
    args = dict(sims=64, seed=1102, collect_players=True)
    plain = simulate(pack, "SF", "LV", **args)
    traced = simulate(pack, "SF", "LV", trace_index=0, trace_details=True, **args)
    assert_frame_equal(plain["draws"], traced["draws"], check_exact=True)
    for key, values in plain["player_arrays"].items():
        np.testing.assert_array_equal(values, traced["player_arrays"][key])
    data = copy.deepcopy(json.loads(Path("generated-artifacts/phase11c/LV_SF_broadcast.json").read_text()))
    wp = pickle.loads(Path("generated-artifacts/workflow-resources/replay_wp.pickle").read_bytes())
    rows = finite_json(traced["play_log"].to_dict("records"))
    data["plays"] = replay_probabilities(wp, rows, "SF", data["official_home_win_probability"],
                                        data["official_pregame_spread"])
    data["preview_only"] = "Instrumentation sample, index 0 of 64; NOT a selected or published kit."
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(data["plays"])
    (root/"trace-sample.json").write_text(json.dumps(finite_json(data), allow_nan=False))
    events = [e for row in rows for e in row["special_events"]]
    report = dict(same_seed_scores_team_stats_player_draws_identical=True, sims=64, seed=1102,
                  events=events, unsupported=["gross punt distance", "punt return yards",
                    "kickoff returner identity/separate return yards", "coin winner/choice"],
                  code_checksum=__import__("hashlib").sha256(Path("src/pbp_sim/core.py").read_bytes()).hexdigest())
    (root/"trace-report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
