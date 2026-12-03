import numpy as np
import pytest
from src.pbp_sim.final_round import fine_cell
from src.pbp_sim.core import simulate
from src.pbp_sim.training import DIRECTORY
import json
import hashlib
from pathlib import Path
import pandas as pd


def test_fine_policy_field_orientation_and_range():
    assert fine_cell(4,8,0,60)!=fine_cell(4,43,0,60)
    cells={int(fine_cell(d,f,s,t)) for d in (1,2,4,7,15)
        for f in range(2,100,5) for s in (-14,-5,-1,1,5,14) for t in (10,60,180,600,1800)}
    assert cells==set(range(3000))


def test_trace_selection_does_not_change_draws():
    files=list(DIRECTORY.glob("kernels_2026_before_week_09.json"))
    if not files:pytest.skip("Local research inputs unavailable")
    pack=json.loads(files[0].read_text())
    a=simulate(pack,"SF","LV",sims=10,seed=31)
    b=simulate(pack,"SF","LV",sims=10,seed=31,trace_index=5)
    np.testing.assert_array_equal(a["draws"],b["draws"])
    assert b["play_log"].iloc[-1].home_score==b["draws"].iloc[5].home_points
    assert b["play_log"].iloc[-1].away_score==b["draws"].iloc[5].away_points


@pytest.mark.parametrize("seed", [31, 1102])
@pytest.mark.parametrize("collect_players", [False, True])
def test_opt_in_trace_preserves_all_results(seed, collect_players):
    folder=Path("generated-artifacts/pbp-flow-realism/frozen")
    file=folder/"inputs/kernels_2026_before_week_09_SF_LV.json"
    if not file.exists():
        pytest.skip("Local frozen research inputs unavailable")
    pack=json.loads(file.read_text())
    pack["flow_parameters"]=json.loads((folder/"parameters.json").read_text())
    args=dict(sims=16,seed=seed,collect_players=collect_players)
    off=simulate(pack,"SF","LV",**args)
    on=simulate(pack,"SF","LV",trace_index=5,trace_details=True,**args)
    assert off["play_log"].empty
    pd.testing.assert_frame_equal(off["draws"],on["draws"],check_exact=True)
    pd.testing.assert_frame_equal(off["players"],on["players"],check_exact=True)
    assert off["player_arrays"].keys()==on["player_arrays"].keys()
    for key in off["player_arrays"]:
        np.testing.assert_array_equal(off["player_arrays"][key],on["player_arrays"][key])
    if collect_players:
        # Captured from the original frozen core, SHA d0380233..., BEFORE edits.
        expected={31:"157dca19a17cfaa8e1e99d86838439440eb094c0fa00a1ccd3315733fb07464d",
                  1102:"cf9e54d2bed38059b6ed4a63951837b0b5501124f89e5b065af5825fd9aa61f0"}
        digest=hashlib.sha256(off["draws"].to_csv(index=False).encode())
        for key,values in sorted(off["player_arrays"].items()):
            digest.update(str(key).encode())
            digest.update(values.tobytes())
        assert digest.hexdigest()==expected[seed]
    for key in off["flow_audit"]:
        if isinstance(off["flow_audit"][key],np.ndarray):
            np.testing.assert_array_equal(off["flow_audit"][key],on["flow_audit"][key])
        else:
            assert off["flow_audit"][key]==on["flow_audit"][key]
    final=on["play_log"].iloc[-1]
    first=on["play_log"].iloc[0]
    assert first.opening_receiver == first.team
    assert first.second_half_receiver != first.opening_receiver
    assert set(first.timeouts_before) == {"SF", "LV"}
    assert first.timeouts_before == {"SF":3, "LV":3}
    kicks = [e for row in on["play_log"].special_events for e in row if e["event"] == "kickoff"]
    assert kicks[0]["context"] == "opening"
    assert kicks[0]["team"] == first.team
    for _, row in on["play_log"].iterrows():
        assert all(0 <= n <= 3 for n in row.timeouts_after.values())
        assert row.punt_distance is None and row.punt_return_yards is None
        for e in row.special_events:
            if e["event"] in ("extra_point", "two_point_attempt"):
                assert row.event == "touchdown"
                assert e["points"] in (0,1,2)
                assert e["result"] == ("made" if e["points"] else "missed")
    second_half=[e for e in kicks if e["context"]=="second_half"]
    assert len(second_half)==1 and second_half[0]["team"] == first.second_half_receiver
    assert final.home_score==on["draws"].iloc[5].home_points
    assert final.away_score==on["draws"].iloc[5].away_points
    assert final.player_stats
    if collect_players:
        for entry in final.player_stats:
            matches=[values[5] for (team,pid,role,stat),values in on["player_arrays"].items()
                     if team==entry["team"] and str(pid)==entry["player_id"] and stat==entry["stat"]]
            assert matches, entry
            # QB rushing totals include scrambles/kneels as well as designed runs.
            assert entry["value"] in matches, entry
