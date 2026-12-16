"""Publication invariants: no real locks, paid calls, or model fits."""
import copy
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock
import pandas as pd
import pytest
from src.publication_policy import transition, release_at, market_probability, material_changes
from src.official_public import evaluate, status_for
from src.workflow_settings import defaults, validate

AT=datetime(2026,11,3,14,tzinfo=timezone.utc)


def payload(**kwargs):
    p=dict(game_id="2026_09_JAX_BAL",season=2026,week=9,home_team="BAL",away_team="JAX",
        kickoff="2026-11-06T01:15:00Z",published_at=AT.isoformat(),tier="Unlocked",
        summary=dict(projected_margin=-7.2,projected_total=42.8,win_probability_home=.3),
        published_line=dict(spread=-10.5,total=39.5,home_price=-110,away_price=-105,
                            over_price=-110,under_price=-110,home_moneyline=300,away_moneyline=-350),
        conditions=dict(qbs={"BAL":"QB A","JAX":"QB B"},weather=dict(wind=5,roof="open"),
                        unit_indices={"BAL:RB":.1}),margin_sigma=13.5)
    p.update(kwargs)
    return p


def first(p=None):
    return transition(p or payload(),None,AT,defaults())


def hold():
    """The older hold rule: news plus edge before a pick changes."""
    return {**defaults(),"follow_model":False}


def test_pick_follows_model_without_news_or_edge():
    # BAL @ CAR, Nov 22: published BAL +2.5 / Under 44.5, then the model moved to
    # CAR by 2.8 and 44.6 with no news. The pick must move with it.
    p=payload(game_id="2026_11_BAL_CAR",home_team="CAR",away_team="BAL",
        summary=dict(projected_margin=2.2,projected_total=44.1,win_probability_home=.58),
        published_line=dict(spread=2.5,total=44.5,home_price=-120,away_price=102,over_price=-105,under_price=-115,
                            home_moneyline=-138,away_moneyline=118))
    old=transition(p,None,AT,defaults())
    assert old["published_pick"]["ats_pick"]=="BAL +2.5" and old["published_pick"]["ou_pick"]=="Under 44.5"
    new=copy.deepcopy(p);new["summary"].update(projected_margin=2.8,projected_total=44.6,win_probability_home=.59)
    r=transition(new,old,AT+timedelta(hours=1),defaults())
    assert r["published_pick"]["ats_pick"]=="CAR -2.5" and r["published_pick"]["ou_pick"]=="Over 44.5"
    assert r["published_pick"]["ats_price"]==-120 and r["published_pick"]["ou_price"]==-105
    assert r["pick_contract"]["spread"]["was"]=="BAL +2.5"
    assert r["pick_contract"]["spread"]["first"]["side"]=="BAL"
    view=evaluate(r)["picks"]
    assert view["spread"]["value"]==pytest.approx(.3) and view["total"]["value"]==pytest.approx(.1)
    # The older rule would have held both.
    kept=transition(new,old,AT+timedelta(hours=1),hold())
    assert kept["published_pick"]["ats_pick"]=="BAL +2.5" and kept["published_pick"]["ou_pick"]=="Under 44.5"


def test_line_move_alone_changes_pick_when_following_model():
    old=first();new=payload();new["published_line"]["spread"]=-6
    r=transition(new,old,AT+timedelta(hours=1),defaults())
    assert r["published_pick"]["ats_pick"]=="JAX -6"


def test_winner_follows_model_favorite():
    old=first();new=payload();new["summary"]["win_probability_home"]=.51
    r=transition(new,old,AT+timedelta(hours=1),defaults())
    assert r["pick_contract"]["winner"]["side"]=="BAL"


def test_original_entry_survives_line_cross_and_model_updates():
    old=first(); before=copy.deepcopy(old)
    new=payload();new["published_line"]["spread"]=-6
    new["summary"]["projected_margin"]=-9
    latest=transition(new,old,AT+timedelta(hours=1),hold())
    assert old==before
    assert latest["published_pick"]["ats_pick"]=="BAL +10.5"
    view=evaluate(latest,dict(state="Final",home_score=10,away_score=33))["picks"]["spread"]
    assert view["result"]=="L"
    assert view["line"]==10.5 and view["value"]==-3 and view["tag"]=="close"
    assert "now BAL +6" in view["line_note"]
    assert latest["pick_contract"]["spread"]["first"]["line"]==10.5


@pytest.mark.parametrize("material,edge,flips",[(False,3,False),(True,1.49,False),(True,1.5,True),(True,3,True)])
def test_spread_flip_requires_both_conditions(material,edge,flips):
    old=first();new=payload()
    new["summary"]["projected_margin"]=-10.5-edge
    if material:new["conditions"]["qbs"]["BAL"]="Backup"
    result=transition(new,old,AT+timedelta(hours=1),hold())
    assert (result["pick_contract"]["spread"]["side"]=="JAX")==flips
    if flips:
        c=result["pick_contract"]["spread"]
        assert c["was"]=="BAL +10.5" and c["line"]==-10.5
        assert c["first"]["side"]=="BAL"
        assert evaluate(result,dict(state="Final",home_score=10,away_score=33))["picks"]["spread"]["result"]=="W"


@pytest.mark.parametrize("edge,flips",[(1.99,False),(2,True)])
def test_total_flip_and_grade_entry(edge,flips):
    old=first();new=payload()
    new["conditions"]["weather"]["roof"]="closed"
    new["published_line"]["total"]=41
    new["summary"]["projected_total"]=41-edge
    r=transition(new,old,AT+timedelta(hours=2),hold())
    assert r["published_pick"]["ou_pick"]==("Under 41" if flips else "Over 39.5")


@pytest.mark.parametrize("prob,flip",[(.559,False),(.56,True)])
def test_winner_flip_threshold(prob,flip):
    old=first();new=payload()
    new["published_line"].update(home_moneyline=-110,away_moneyline=-110)
    new["summary"]["win_probability_home"]=prob
    new["conditions"]["qbs"]["BAL"]="Backup"
    r=transition(new,old,AT+timedelta(hours=1),hold())
    assert (r["pick_contract"]["winner"]["side"]=="BAL")==flip
    assert evaluate(r)["picks"]["winner"]["pick"]==r["pick_contract"]["winner"]["side"]


def test_freeze_exact_boundary_and_configuration():
    p=payload();old=first()
    ko=datetime.fromisoformat(p["kickoff"])
    assert transition(p,old,ko-timedelta(hours=2,microseconds=1),defaults())
    assert transition(p,old,ko-timedelta(hours=2),defaults()) is None
    assert transition(p,old,ko+timedelta(seconds=1),defaults()) is None
    assert transition(p,old,ko-timedelta(hours=3),{**defaults(),"freeze_hours":4}) is None


def test_prices_stay_at_first_or_flip_not_followup_publication():
    old=first();p=payload();p["published_line"]["home_price"]=-125
    r=transition(p,old,AT+timedelta(hours=1),hold())
    assert r["published_pick"]["ats_price"]==-110
    p["summary"]["projected_margin"]=-14;p["conditions"]["qbs"]["BAL"]="Backup"
    r=transition(p,r,AT+timedelta(hours=2),hold())
    assert r["published_pick"]["ats_price"]==-105
    assert r["pick_contract"]["spread"]["first"]["price"]==-110


def test_unknown_availability_does_not_authorize_flip():
    old=payload();new=payload();old["conditions"]["unit_indices"]={}
    new["conditions"]["unit_indices"]={"BAL:RB":.9}
    assert not material_changes(old,new,defaults())
    old["conditions"]["unit_indices"]={"BAL:RB":.1}
    assert material_changes(old,new,defaults())


def test_wind_delta_or_roof_not_constant_wind():
    old=payload();new=payload();new["conditions"]["weather"]["wind"]=20
    assert material_changes(old,new,defaults())
    assert not material_changes(new,new,defaults())


@pytest.mark.parametrize("ko,expected",[("2026-10-30T00:15:00Z","2026-10-27T13:00:00+00:00"),
    ("2026-11-06T01:15:00Z","2026-11-03T14:00:00+00:00"),
    ("2026-11-10T01:15:00Z","2026-11-03T14:00:00+00:00")])
def test_tuesday_ct_including_dst_and_monday(ko,expected):
    assert release_at(ko).isoformat()==expected


def test_spread_implied_probability_is_labeled_and_uses_fit():
    p=payload();p["published_line"]={"spread":-5,"total":40}
    prob,source=market_probability(p["published_line"],p["margin_sigma"])
    assert .3<prob<.4 and source=="Spread-implied estimate"
    w=evaluate(p)["picks"]["winner"]
    assert w["probability_source"]==source
    assert w["market"]==pytest.approx(1-prob)
    assert market_probability(p["published_line"],None)[0] is None


@pytest.mark.parametrize("home,tag",[(.52,"close"),(.594,"close"),(.596,"lean"),(.694,"lean"),
    (.696,"strong"),(.76,"strong"),(.30,"strong"),(.45,"close")])
def test_winner_tag_is_sim_win_percent_only(home,tag):
    p=payload();p["summary"]["win_probability_home"]=home
    # A heavy market favorite (no edge) and a pick'em price give the same tag.
    for prices in ((-700,500),(-110,-110)):
        p["published_line"].update(home_moneyline=prices[0],away_moneyline=prices[1])
        assert evaluate(p)["picks"]["winner"]["tag"]==tag


@pytest.mark.parametrize("score",[None,float("nan"),pd.NA])
def test_missing_scores_are_not_finals(score):
    conn=Mock();conn.execute.return_value.fetchone.return_value=None
    s=status_for(dict(game_id="test",grade=dict(home_score=score,away_score=score)),conn)
    assert s["state"]=="Scheduled"
    assert s["home_score"] is None


def test_future_game_is_scheduled_even_if_stale_score_exists():
    conn=Mock();conn.execute.side_effect=AssertionError("Do not read stale scores before kickoff")
    assert status_for(dict(game_id="x",kickoff=(datetime.now(timezone.utc)+timedelta(days=1)).isoformat()),conn)["state"]=="Scheduled"


def test_no_fake_market_or_missing_projection_is_published():
    p=payload();p["published_line"]["spread"]=None
    with pytest.raises(ValueError,match="captured"):first(p)


def test_schedule_settings_validation():
    assert validate({})["first_manual_approval"] is False
    for key,val in [("first_manual_approval","yes"),("freeze_hours",-1),("wind_change_mph",float("nan")),("availability_change",True)]:
        with pytest.raises(ValueError):validate({key:val})


def test_flip_and_flip_back_preserve_original_first_clv():
    a=first();p=payload();p["conditions"]["qbs"]["BAL"]="Backup";p["summary"]["projected_margin"]=-14
    b=transition(p,a,AT+timedelta(hours=1),hold())
    p["conditions"]["qbs"]["BAL"]="QB A";p["summary"]["projected_margin"]=-6;p["published_line"]["spread"]=-9
    c=transition(p,b,AT+timedelta(hours=2),hold())
    assert c["published_pick"]["ats_pick"]=="BAL +9"
    assert c["pick_contract"]["spread"]["first"]==a["pick_contract"]["spread"]["first"]
    assert c["pick_contract"]["spread"]["was"]=="JAX -10.5"


def test_moneylines_are_paired_by_book_and_retained(monkeypatch):
    from src.publication_runtime import retain_probability
    rows=[]
    for book,home,away in (("a",-200,170),("b",-180,160)):
        rows.extend(dict(book=book,side=side,price=price,pulled_at=AT,pull_id=1,market="h2h",number=None)
                    for side,price in (("home",home),("away",away)))
    # An unpaired outlier must not enter the consensus.
    rows.append(dict(book="unpaired",side="home",price=-1000,pulled_at=AT,pull_id=1,market="h2h",number=None))
    conn=Mock();conn.execute.return_value.fetchall.return_value=rows
    p=payload();p["published_line"]={"spread":2,"total":40}
    got=retain_probability(p,conn)["published_line"]
    expected=sum(market_probability(dict(home_moneyline=h,away_moneyline=a))[0] for h,a in ((-200,170),(-180,160)))/2
    assert got["market_home_probability"]==pytest.approx(expected)
    assert got["home_win_price"]==-180
    assert got["probability_source"]=="De-vigged moneyline"


def test_first_sim_line_is_distinct_from_publication_entry():
    p=payload();p["first_line"]={"spread":-11,"total":40,"timestamp":"2026-11-03T06:00:00Z"}
    a=first(p);new=payload();new["first_line"]={"spread":0,"total":45}
    b=transition(new,a,AT+timedelta(hours=1),defaults())
    assert b["first_line"]==p["first_line"]
    assert b["pick_contract"]["spread"]["first"]["line"]==10.5
