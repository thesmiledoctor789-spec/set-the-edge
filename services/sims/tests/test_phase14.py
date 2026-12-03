import numpy as np
import pandas as pd
import pytest
from src.td_scorers import official_probabilities, ordered_probabilities, rank, settle, record_summary
from src.situational_usage import apply, COUNTS


def test_td_probabilities_are_official_draws_and_order_normalizes():
    players=[dict(player_id="a",player_name="A",team="H",inside5_carries_share=1)]
    result=official_probabilities(players,{"a":{"anytime_td":np.array([0,1,2,3])}})
    assert [r["probability"] for r in result["probabilities"]]==[.75,.5]
    order={k:np.array([[0,0,-1,-1],[0,0,0,0],[0,0,0,0]]) for k in ("first","last")}
    out=ordered_probabilities(dict(players=players,td_scorers=result),order,"H","A","test")
    for category in ("first_td","last_td"):
        assert sum(r["probability"] for r in out["probabilities"] if r["category"]==category)+out["other"][category]==pytest.approx(1)


def test_no_passing_td_credit_or_conversion_double_count():
    plays=pd.DataFrame([
        dict(play_id=1,touchdown=1,td_player_id="receiver",two_point_attempt=0,play_type="pass"),
        dict(play_id=2,touchdown=1,td_player_id="qb",two_point_attempt=1,play_type="run"),
        dict(play_id=3,touchdown=1,td_player_id="qb",two_point_attempt=0,play_type="no_play")])
    lean=dict(player_id="receiver",price=200,category="last_td")
    assert settle(lean,plays,participated={"receiver"})["units"]==2
    assert settle({**lean,"player_id":"qb"},plays,participated={"qb"})["result"]=="L"
    assert settle(lean,plays,participated=set())["result"]=="V"
    assert settle(lean,plays,participated=None)["result"]==""


def test_personal_zero_history_and_proxy_no_future_leakage():
    rows=[]
    for week,snap in [(1,.17),(2,.17),(3,.03),(4,.03),(5,1.)]:
        row=dict(player_id="te",season=2026,week=week,targets=0,carries=0,
                 snap_share=snap,offense_snaps=60*snap,team_targets=30,team_carries=30)
        row.update({c:0 for c in COUNTS})
        row.update({"team_"+c:5 for c in COUNTS})
        rows.append(row)
    p=pd.DataFrame([dict(player_id="te",position="TE")])
    result=apply(p,pd.DataFrame(rows),2026,5).iloc[0]
    assert 0.03 <= result.snap_share_proxy < .1
    assert result.target_share==0
    assert result.inside5_carries_share==0
    assert result.route_participation_source=="snap-share proxy"


def test_market_ev_threshold_and_no_fake_devig():
    result=dict(td_scorers=dict(probabilities=[dict(player_id="p",player_name="P",team="T",
        category="anytime_td",probability=.5)]))
    quote=dict(player_id="p",stat="anytime_td",book="Book",over_price=200,under_price=None,timestamp="2026-01-01")
    row=rank(result,[quote])[0]
    assert row["ev"]==.5 and row["qualified"] and row["market_probability"] is None
    assert record_summary([{**row,"result":"W","units":2}])["rows"][0]["wins"]==1


def test_order_capture_does_not_change_engine_outcomes():
    import json
    from pathlib import Path
    from src.pbp_sim.core import simulate
    path=Path("generated-artifacts/urgent-tb-chi/2026_09_TB_CHI/engine-pack.json")
    if not path.exists():
        pytest.skip("Retained private verification pack unavailable")
    pack=json.loads(path.read_text())
    plain=simulate(pack,"CHI","TB",sims=32,seed=1102,collect_players=True)
    ordered=simulate(pack,"CHI","TB",sims=32,seed=1102,collect_players=True,capture_td_order=True)
    pd.testing.assert_frame_equal(plain["draws"],ordered["draws"],check_exact=True)
    for key in plain["player_arrays"]:
        np.testing.assert_array_equal(plain["player_arrays"][key],ordered["player_arrays"][key])
