import copy
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src.player_availability import redistribute, ALLOC_SHARES
from src.qb_rushing_profile import for_qb
from src.pbp_sim.core import score_aware_actions, simulate


@pytest.mark.parametrize("down,quarter,seconds,diff,action,allowed", [
    (2, 2, 400, -14, 3, False), (3, 3, 400, 0, 2, False),
    (2, 2, 5, -14, 3, True), (4, 4, 23, -14, 3, False),
    (4, 4, 100, -3, 3, True), (4, 4, 100, -1, 2, False),
    (4, 2, 100, -14, 3, True), (4, 5, 600, -7, 3, False),
    (4, 5, 600, -3, 3, True), (1, 4, 60, -14, 3, False),
])
def test_score_aware_decisions(down, quarter, seconds, diff, action, allowed):
    actual = score_aware_actions(
        np.array([action]), np.array([.95]), np.array([[.4, .4, .1, .1]]),
        np.array([down]), np.array([seconds]), np.zeros((1, 2), int),
        np.array([0]), np.array([0]), np.array([False]),
        np.array([quarter]), np.array([quarter == 5]), np.array([diff]))
    assert (actual[0] == action) == allowed
    if not allowed:
        assert actual[0] in (0, 1)


def test_multiplier_loss_stays_with_rbs():
    p = pd.DataFrame(dict(player_name=["QB", "Tuten", "Rodriguez", "Allen", "WR"],
                          position=["QB", "RB", "RB", "RB", "WR"],
                          is_out=[False]*5, share_multiplier=[1, .7, 1, 1, 1]))
    for col in ALLOC_SHARES:
        base = [0, .15, .05, .1, .7] if "target" in col else [.1, .6, .2, .1, 0]
        p["_unscaled_"+col] = base
        p[col] = p["_unscaled_"+col] * p.share_multiplier
    actual, moves = redistribute(p)
    np.testing.assert_allclose(actual.carry_share, [.1, .42, .32, .16, 0])
    np.testing.assert_allclose(actual.target_share, [0, .105, .065, .13, .7])
    assert set(moves.recipient) == {"Rodriguez", "Allen"}


def qb_row(pid, year, week, depth=2, **changes):
    row = dict(player_id=pid, season=year, week=week, position="QB", depth_rank=depth,
               dropbacks=25., carries=3., snap_share=1., designed_runs=1., kneels=1.,
               scrambles=1., team_non_scramble_carries=20., non_scramble_yards=2.,
               designed_run_yards=3., scramble_yards=4., team="ANY")
    row.update(changes)
    return row


def test_individual_profile_never_inherits_lamar_or_future_stats():
    rows = [qb_row("backup", 2022, 1), qb_row("fagnano", 2026, 8),
            qb_row("lamar", 2023, 1, depth=1, designed_runs=15),
            qb_row("fagnano", 2026, 9, designed_runs=99)]
    first = for_qb(SimpleNamespace(history=pd.DataFrame(rows)), 2026, 9, "fagnano")
    rows[2]["designed_runs"] = 1000
    rows[2]["team"] = "BAL"
    rows[3]["designed_runs"] = 1000
    rows.extend(qb_row("fagnano", 2026, i, dropbacks=0, carries=0, designed_runs=0,
                       scrambles=0, kneels=0, snap_share=0) for i in range(1, 8))
    second = for_qb(SimpleNamespace(history=pd.DataFrame(rows)), 2026, 9, "fagnano")
    assert first == second


def fixture():
    from src.pbp_sim.phase11b import FROZEN, parameters
    path = next((FROZEN/"inputs").glob("*_SF_LV.json"), None)
    if path is None:
        pytest.skip("Private frozen fixture unavailable")
    pack = json.loads(path.read_text())
    pack["flow_parameters"] = parameters()[0]
    return pack


def test_previous_core_same_seed_when_new_policy_and_inputs_disabled():
    path = Path("generated-artifacts/part-b/previous_core.py")
    if not path.exists():
        pytest.skip("Original private source snapshot unavailable")
    spec = importlib.util.spec_from_file_location("previous_core_test", path)
    old = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(old)
    pack = fixture()
    a = old.simulate(copy.deepcopy(pack), "SF", "LV", sims=32, seed=73, collect_players=True)
    b = simulate(copy.deepcopy(pack), "SF", "LV", sims=32, seed=73, collect_players=True)
    pd.testing.assert_frame_equal(a["draws"], b["draws"])
    assert a["player_arrays"].keys() == b["player_arrays"].keys()
    for key in a["player_arrays"]:
        np.testing.assert_array_equal(a["player_arrays"][key], b["player_arrays"][key])
    assert a["flow_audit"] == b["flow_audit"]


def test_v2_capture_and_trace_do_not_change_outcomes():
    pack = fixture()
    pack["decision_policy_version"] = 2
    a = simulate(copy.deepcopy(pack), "SF", "LV", sims=32, seed=73, collect_players=True)
    b = simulate(copy.deepcopy(pack), "SF", "LV", sims=32, seed=73, collect_players=True,
                 capture_touchdowns=True, trace_index=0)
    pd.testing.assert_frame_equal(a["draws"], b["draws"])
    for key in a["player_arrays"]:
        np.testing.assert_array_equal(a["player_arrays"][key], b["player_arrays"][key])
