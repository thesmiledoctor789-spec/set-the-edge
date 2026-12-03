"""Shadow-only grading, immutable evidence and same-seed observation tests."""
import copy
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import uuid

import numpy as np
import pandas as pd
import pytest
from src import shadow_picks as picks, shadow_report as report, shadow_store as store


def distribution(values):
    return picks.empirical(values)


def market():
    return dict(spread=3., total=44., home_price=-110, away_price=-110,
                over_price=-110, under_price=-110, ml_home_price=-150, ml_away_price=130,
                market_home_win_probability=.58)


def forecast(margin=5, total=46, win=.65):
    return picks.forecast(margin, total, win,
        dict(spread=distribution([1,3,5,7]), total=distribution([40,44,46,50])), market(), "SF", "LV")


def test_spread_sign_sides_push_and_prices():
    f = forecast()
    assert f["spread"]["side"] == "SF"
    assert f["spread"]["edge"] == 2
    assert f["spread"]["probability"] == .5
    assert f["total"]["side"] == "Over"
    assert forecast(1,42,.4)["spread"]["side"] == "LV"
    assert forecast(3,44,.5)["spread"]["side"] is None
    assert forecast(3,44,.5)["straight_up"] is None


@pytest.mark.parametrize("side,price,actual,line,expected,units", [
    ("SF",-110,7,3,"W",100/110), ("LV",-110,7,3,"L",-1),
    ("SF",-110,3,3,"P",0), ("Over",-110,45,44,"W",100/110),
    ("Under",120,43,44,"W",1.2), ("LV",130,-7,None,"W",1.3),
])
def test_grading(side, price, actual, line, expected, units):
    row = picks.grade(side,price,actual,line,home="SF",away="LV")
    assert row["result"] == expected
    assert row["units"] == pytest.approx(units)


def test_missing_market_and_prices_do_not_invent_ml():
    m = dict(spread=3,total=None,market_home_win_probability=None)
    f = picks.forecast(5,44,.65,{},m,"SF","LV")
    assert f["spread"]["price"] == -110 and f["spread"]["default_price"]
    assert f["moneyline"]["side"] is None
    assert f["total"]["side"] is None


def test_ml_devig_and_edges():
    assert picks.devig(-110,-110) == .5
    assert forecast()["moneyline"]["side"] == "SF"
    assert forecast()["moneyline"]["edge"] == pytest.approx(7)
    assert forecast(win=.4)["moneyline"]["side"] == "LV"
    with pytest.raises(ValueError):
        picks.devig(-10,100)


def test_consensus_price_never_averages_through_zero():
    rows=[]
    for book,price in (("a",100),("b",-110)):
        rows.extend([dict(book=book,market="h2h",side="home",price=price,pulled_at="2099-01-01T00:00:00Z"),
                     dict(book=book,market="h2h",side="away",price=-110,pulled_at="2099-01-01T00:00:00Z")])
    m=picks.market_snapshot(rows,{},"2099-01-02T00:00:00Z")
    assert abs(m["ml_home_price"]) >= 100 and m["ml_home_price"] in (100,-110)


def test_prop_push_conditional_edge_and_unavailable():
    f = picks.prop_forecast(distribution([0,1,1,2]),1,-110,-110)
    assert f["push_probability"] == .5
    assert f["side"] is None
    assert picks.prop_forecast(None,1,-110,-110)["status"].startswith("Unavailable")
    f = picks.prop_forecast(distribution([0,1,2,3]),.5,150,-180)
    assert f["side"] == "Over" and f["over_probability"] == .75


def test_clv_sign_and_units():
    entry = market()
    close = dict(spread=4,total=45,market_home_win_probability=.63)
    f = forecast()
    assert picks.clv(f["spread"],"spread",entry,close,"SF") == 1
    assert picks.clv(f["total"],"total",entry,close,"SF") == 1
    assert picks.clv(f["moneyline"],"moneyline",entry,close,"SF") == pytest.approx(5)
    assert picks.clv(f["spread"],"spread",entry,None,"SF") is None


def test_consensus_does_not_mix_stale_books_or_unpaired_moneylines():
    at = pd.Timestamp("2099-11-05T12:00:00Z")
    def quote(book,side,price,delta=0):
        return dict(book=book,market="h2h",side=side,price=price,
                    pulled_at=at-pd.Timedelta(minutes=delta),number=None)
    rows=[quote("a","home",-150),quote("a","away",130),
          quote("old","home",-900,10),quote("old","away",600,10),
          quote("unpaired","home",-800)]
    m = picks.market_snapshot(rows,dict(consensus_spread=3,consensus_total=44),at)
    assert m["ml_home_price"] == -150
    assert m["market_home_win_probability"] == picks.devig(-150,130)
    assert m["spread"] == 3 and m["total"] == 44


def test_news_does_not_double_count_games():
    t=datetime.now(timezone.utc)
    rows=[dict(id=1,kind="final",game_id="a",recorded_at=t),
          dict(id=2,kind="news",game_id="a",recorded_at=t+timedelta(minutes=1))]
    assert [r["id"] for r in report.select_runs(rows)] == [1]
    assert [r["id"] for r in report.select_runs(rows,latest=True)] == [2]
    assert report.select_runs(rows[1:]) == []


def test_summary_roi_counts_pushes_and_calibration_excludes_them():
    data=pd.DataFrame([dict(track="Shadow PBP",market="spread",result=r,units=u,probability=.6)
                       for r,u in (("W",100/110),("L",-1),("P",0),("Pending",None))])
    row=report.summary(data).iloc[0]
    assert row.record == "1-1-1" and row.pending == 1 and row.bets == 3
    assert row.roi == pytest.approx((100/110-1)/3)
    bins=report.calibration(data)
    assert bins.Bets.sum() == 2
    assert bins.Hit_Rate.iloc[0] == .5


def test_props_validate_roster_prices_and_anytime_line():
    run=dict(payload=dict(roster=[dict(player_id="p",player_name="Player",team="SF")],
        players={"p":{"passing_tds":distribution([0,1,2])}},official_players={},
        engine_version="same-frozen-parameters",official_version="official",bundle_id="bundle"))
    payload=dict(player_id="p",stat="passing_tds",line=.5,over_price=-110,under_price=-110,book="Book")
    saved=store.validate_prop(run,payload)
    assert saved["forecasts"]["Shadow PBP"]["over_probability"] == pytest.approx(2/3)
    assert saved["forecasts"]["Player Layer"]["probability"] is None
    for override in (dict(player_id="wrong"),dict(line=float("nan")),dict(over_price=50),
                     dict(book=""),dict(stat="anytime_td",line=1)):
        with pytest.raises(ValueError):
            store.validate_prop(run,{**payload,**override})


def frozen_pack():
    from src.pbp_sim.phase11b import FROZEN, parameters
    frozen, _ = parameters()
    pack=json.loads((FROZEN/"inputs/kernels_2026_before_week_09_SF_LV.json").read_text())
    pack["flow_parameters"]=frozen
    return pack


def test_touchdown_capture_identical_scores_team_stats_and_existing_player_draws():
    from src.pbp_sim.core import simulate
    pack=frozen_pack()
    before=copy.deepcopy(pack)
    plain=simulate(pack,"SF","LV",sims=256,seed=1209,collect_players=True)
    captured=simulate(pack,"SF","LV",sims=256,seed=1209,collect_players=True,capture_touchdowns=True)
    pd.testing.assert_frame_equal(plain["draws"],captured["draws"],check_exact=True)
    pd.testing.assert_frame_equal(plain["players"],captured["players"],check_exact=True)
    assert plain["player_arrays"].keys() == captured["player_arrays"].keys()
    for key in plain["player_arrays"]:
        np.testing.assert_array_equal(plain["player_arrays"][key],captured["player_arrays"][key])
    assert pack == before and plain["touchdown_arrays"] == {}
    for side in ("home","away"):
        team="SF" if side=="home" else "LV"
        arrays=captured["touchdown_arrays"]
        passing=sum((v for (t,p,s),v in arrays.items() if t==team and s=="passing_tds"),np.zeros(256))
        receiving=sum((v for (t,p,s),v in arrays.items() if t==team and s=="receiving_tds"),np.zeros(256))
        rushing=sum((v for (t,p,s),v in arrays.items() if t==team and s=="rushing_tds"),np.zeros(256))
        np.testing.assert_array_equal(passing,receiving)
        np.testing.assert_array_equal(rushing+receiving,captured["draws"][side+"_touchdowns"])
    assert all(np.equal(v,np.floor(v)).all() for v in captured["touchdown_arrays"].values())


def test_captured_blend_is_average_not_engine_anchor():
    batch=dict(draws=pd.DataFrame(dict(home_points=[24,30],away_points=[20,20])),
               player_arrays={},touchdown_arrays={})
    official=dict(summary=dict(projected_margin=3.,projected_total=42.,win_probability_home=.6),
                  lean_distributions=dict(spread=distribution([2,4]),total=distribution([40,44]),players={}),
                  model_version="team",bundle_id="bundle",simmed_at="2099-01-01T00:00:00Z")
    snapshot=copy.deepcopy(official)
    result=picks.build(batch,official,market(),"SF","LV","frozen",seed=1209)
    assert result["forecasts"]["Shadow PBP"]["margin"] == 7
    assert result["forecasts"]["Blend"]["margin"] == 5
    assert result["forecasts"]["Blend"]["total_mean"] == 44.5
    assert official == snapshot and result["anchored"] is False


def test_unknown_actual_is_not_a_zero_stat():
    prop=dict(game_id="g",week=9,entered_at="2099-01-01",payload=dict(player_id="p",
        player_name="P",stat="rushing_yards",line=45.5,book="b",
        forecasts={"Shadow PBP":dict(side="Over",price=-110,probability=.6,edge=5,status="Recorded")}))
    frame=report.prop_grades([prop],{},{"g"})
    assert frame.iloc[0].result == "Pending"
    assert pd.isna(frame.iloc[0].actual)


def test_official_player_capture_copies_existing_allocations_only():
    from src.player_project import capture_shadow_draws
    fields = ("pass_yards","rush_yards","receiving_yards","receptions","rush_attempts",
              "targets","completions","pass_tds","rush_tds","receiving_tds")
    draws = {key: np.arange(6).reshape(3,2).copy() for key in fields}
    before = copy.deepcopy(draws)
    sink = {}
    capture_shadow_draws(pd.DataFrame([{"player_id":"a"},{"player_id":"b"}]), draws, sink)
    for key in fields:
        np.testing.assert_array_equal(draws[key], before[key])
    np.testing.assert_array_equal(sink["a"]["anytime_td"], 2*draws["rush_tds"][:,0])
    sink["a"]["passing_tds"][0] = 999
    assert draws["pass_tds"][0,0] == 0






def test_shadow_values_cannot_enter_reviewed_public_snapshot():
    from src import public_publish
    obs=dict(tier="Unlocked",saved_at="2099-11-01",inputs={},results=dict(
        summary=dict(projected_margin=3.,projected_total=44.,shadow={"value":"SHADOW_PRIVATE_SENTINEL"}),
        players=[],distribution=[],lean_distributions={},model_version="team",
        shadow_picks={"value":"SHADOW_PRIVATE_SENTINEL"}))
    g=pd.Series(dict(game_id="2099_09_LV_SF",season=2099,week=9,home_team="SF",away_team="LV",
                     gameday="2099-11-09",gametime="20:15"))
    text=json.dumps(public_publish.snapshot(g,obs))
    assert "SHADOW_PRIVATE_SENTINEL" not in text and "shadow" not in text.lower()


@pytest.fixture
def connection():
    if not os.getenv("DATABASE_URL"):
        pytest.skip("Development database required")
    from src.simlab_store import connect
    conn=connect()
    try:
        yield conn
    finally:
        conn.rollback()
        conn.close()


def test_database_append_only_kickoff_and_no_backfill(connection):
    from psycopg.types.json import Jsonb
    import psycopg
    c=connection
    def job(start="clock_timestamp()"):
        return c.execute("INSERT INTO ledger_workflow_jobs(slot,kind,game_id,season,week,status,started_at) "
                         f"VALUES(%s,'final','2099_09_LV_SF',2099,9,'running',{start}) RETURNING id",
                         (str(uuid.uuid4()),)).fetchone()["id"]
    def insert(jid, ko="clock_timestamp()+interval '1 day'"):
        return c.execute("INSERT INTO ledger_shadow_runs(workflow_job_id,game_id,season,week,kind,kickoff_at,payload) "
                         f"VALUES(%s,'2099_09_LV_SF',2099,9,'final',{ko},%s) RETURNING id",
                         (jid,Jsonb({"test":True}))).fetchone()["id"]
    rid=insert(job())
    kickoff=c.execute("SELECT kickoff_at FROM ledger_shadow_runs WHERE id=%s",(rid,)).fetchone()["kickoff_at"]
    prop=c.execute("INSERT INTO ledger_shadow_props(run_id,game_id,kickoff_at,entry_key,payload) "
                   "VALUES(%s,'2099_09_LV_SF',%s,%s,'{}') RETURNING id",
                   (rid,kickoff,str(uuid.uuid4()))).fetchone()["id"]
    for command in ("UPDATE ledger_shadow_runs SET payload='{}' WHERE id=%s",
                    "DELETE FROM ledger_shadow_runs WHERE id=%s"):
        with pytest.raises(psycopg.errors.RaiseException):
            with c.transaction():
                c.execute(command,(rid,))
    for command in ("UPDATE ledger_shadow_props SET payload='{}' WHERE id=%s",
                    "DELETE FROM ledger_shadow_props WHERE id=%s"):
        with pytest.raises(psycopg.errors.RaiseException):
            with c.transaction():
                c.execute(command,(prop,))
    with pytest.raises(psycopg.errors.RaiseException):
        with c.transaction():
            insert(job(), "clock_timestamp()-interval '1 second'")
    with pytest.raises(psycopg.errors.RaiseException):
        with c.transaction():
            insert(job("'2000-01-01'::timestamptz"))


def test_public_reader_cannot_query_any_shadow_relation(connection):
    import psycopg
    for name in ("ledger_shadow_control","ledger_shadow_runs","ledger_shadow_props","ledger_shadow_actuals"):
        privileges=connection.execute("SELECT has_table_privilege('ledger_public_reader',%s,'SELECT') AS allowed",
                                       (name,)).fetchone()
        assert privileges["allowed"] is False
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with connection.transaction():
                connection.execute("SET LOCAL ROLE ledger_public_reader")
                connection.execute("SELECT * FROM "+name+" LIMIT 1")
