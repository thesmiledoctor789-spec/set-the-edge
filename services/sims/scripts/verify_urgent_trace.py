"""Exact retained-Final and same-seed regressions for the two reported games."""
import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd

from src import simlab
from src.pbp_sim.core import simulate
from src.pbp_sim.replay_checks import validate_scores
from src.pbp_sim.story_runtime import current_pack
from src.player_usage import retained_usage
from src.retained_inference import retained_bundle
from src.workflow_kit import _same_forecast


def verify(root, job_id):
    record = json.loads((root / f"job-{job_id}.json").read_text())
    saved = record["result"]["official"]
    folder = root / record["game_id"]
    package = pickle.loads((folder / "package.pickle").read_bytes())
    b = package["bundle"]
    with retained_usage(saved):
        regenerated = simlab.simulate(retained_bundle(b, saved), record["game_id"],
                                      saved["inputs"], check_kickoff=False)
    _same_forecast(saved, regenerated)
    game = simlab.fixture(b, record["game_id"])
    pack, _ = current_pack(package, game, saved)
    (folder / "engine-pack.json").write_text(json.dumps(pack, default=lambda value: value.tolist()))
    selection = json.loads((folder / "selection.json").read_text())
    args = dict(sims=5000, seed=1102, collect_players=True, capture_touchdowns=True)
    plain = simulate(pack, game.home_team, game.away_team, **args)
    off = simulate(pack, game.home_team, game.away_team, trace_index=selection["index"],
                   trace_details=False, **args)
    on = simulate(pack, game.home_team, game.away_team, trace_index=selection["index"],
                  trace_details=True, **args)
    for result in (off, on):
        pd.testing.assert_frame_equal(plain["draws"], result["draws"], check_exact=True)
        pd.testing.assert_frame_equal(plain["players"], result["players"], check_exact=True)
        for key in plain["player_arrays"]:
            np.testing.assert_array_equal(plain["player_arrays"][key], result["player_arrays"][key])
        selected = result["draws"].iloc[selection["index"]]
        validate_scores(result["play_log"], game.home_team, game.away_team,
                        {game.home_team: selected.home_points, game.away_team: selected.away_points})
    selected = plain["draws"].iloc[selection["index"]]
    report = dict(game_id=record["game_id"], seed=1102, sims=5000, index=selection["index"],
                  forecast_reproduction="PASS (unchanged atol=1e-9, rtol=0)",
                  scores_team_stats_player_draws="EXACT for no trace / details off / details on",
                  per_play_score_check="PASS; conversion annotation included once",
                  score={game.away_team:int(selected.away_points), game.home_team:int(selected.home_points)},
                  conversion_annotations=sum(e["event"] in ("extra_point", "two_point_attempt")
                     for events in on["play_log"].special_events for e in events))
    (folder / "trace-regression.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report), flush=True)
    return report


def main():
    root = Path("generated-artifacts/urgent-tb-chi")
    reports = [verify(root, job_id) for job_id in (451, 403)]
    (root / "trace-regressions.json").write_text(json.dumps(reports, indent=2))


if __name__ == "__main__":
    main()
