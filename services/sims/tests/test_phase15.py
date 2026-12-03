import pandas as pd
import pytest
from src.props_report import rank, role, settle, summarize, segments
from src.props_records import published_rows, public_entry
from src.recap import in_scope
from src.simlab_leans import empirical


def test_starter_rule_and_unknown():
    assert role({"projected_snap_share":.6})=="Starter"
    assert role({"projected_snap_share":.59})=="Backup"
    assert role({"projected_snap_share":.1,"depth_rank":1})=="Starter"
    assert role({})=="Unknown"


def test_combo_ranking_reads_joint_empirical_distribution_not_medians():
    import numpy as np
    game=dict(game_id="g",season=2026,week=9,home_team="H",away_team="A",kickoff="2026-11-10T01:15:00Z")
    result=dict(players=[dict(player_id="p",player_name="Player",team="H",position="RB",projected_snap_share=.7)],
        lean_distributions={"players":{"p":{"rush_rec_yards":empirical(np.array([100,0,100]))}}})
    quote=dict(player_id="p",stat="rush_rec_yards",book="Book",line=50,over_price=100,under_price=-110,
               timestamp="2026-11-09T00:00:00Z")
    rows=rank(game,result,[quote])
    assert len(rows)==1 and rows[0]["side"]=="over"
    assert rows[0]["probability"]==pytest.approx(2/3)
    assert rows[0]["role"]=="Starter"
    assert len(rank(game,result,[quote],include_subthreshold=True))==2


def test_freeze_uses_last_server_publication_before_kickoff():
    frozen=dict(player_id="p",player_name="P",stat="rushing_yards",line=50,side="over",price=200)
    class Result:
        def __init__(self,rows):self.rows=rows
        def fetchone(self):return self.rows[0] if self.rows else None
        def __iter__(self):return iter(self.rows)
    class Conn:
        calls=[]
        def execute(self,query,params):
            self.calls.append(query)
            if "ledger_public_versions" in query:
                return Result([{"payload":{"props":[frozen]}}])
            if "ledger_prop_finals" in query:
                return Result([{"player_id":"p","payload":{"rushing_yards":55}}])
            return Result([{"home_score":20,"away_score":17}])
    conn=Conn()
    payload=dict(game_id="g",season=2025,week=9,kickoff="2025-11-01T00:00:00Z",
                 props=[dict(frozen,line=60,price=-110)])
    row=public_entry(payload,conn)[0]
    assert row["line"]==50 and row["price"]==200 and row["result"]=="W" and row["units"]==2
    assert "published_at < %s" in conn.calls[0] and "ORDER BY published_at DESC,id DESC" in conn.calls[0]


def test_missing_old_public_props_are_not_reconstructed():
    assert published_rows(dict(game_id="g",season=2025,week=9,leans=[],players=[]))==[]


def test_units_push_and_fixed_segments():
    game=pd.Series(dict(game_id="g",season=2026,week=9))
    row=dict(player_id="p",stat="receptions",line=5,side="under",price=-125,role="Backup")
    graded=settle([row],{"p":{"receptions":5}},game)
    assert graded[0]["result"]=="P" and graded[0]["units"]==0 and graded[0]["risk"]==1
    assert summarize(graded)["roi"]==0
    assert [r["label"] for r in segments([])]==[r["label"] for r in segments(graded)]
    assert summarize([])["roi"] is None


def test_scope_uses_chicago_not_utc():
    assert in_scope("2026-11-09T01:20:00Z","sunday")
    assert not in_scope("2026-11-09T01:20:00Z","monday")
    assert in_scope("2026-11-10T01:15:00Z","monday")
