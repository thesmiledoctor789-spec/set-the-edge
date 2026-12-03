import copy
import pytest
from src.official_public import evaluate


@pytest.mark.parametrize("away,home,model,market,team,line,score,result", [
    ("JAX","BAL",-7.2,-10,"BAL",10,(10,33),"L"),
    ("CIN","ATL",-5.9,-3,"CIN",-3,(14,31),"W"),
    ("TB","CHI",6.1,6,"CHI",-6,(30,20),"W"),
])
def test_stored_selection_and_single_margin_convention(away,home,model,market,team,line,score,result):
    stored=dict(ats_pick=f"{team} {line:+g}",ats_pick_team=team,ats_handicap=line,
                ats_price=-110,ou_pick="Under 45",ou_price=-105)
    p=dict(home_team=home,away_team=away,summary=dict(projected_margin=model,projected_total=44),
           published_line=dict(spread=market,total=45),locked_pick=stored)
    before=copy.deepcopy(p)
    x=evaluate(p,dict(state="Final",home_score=score[0],away_score=score[1]))["picks"]["spread"]
    assert x["pick"]==stored["ats_pick"]
    assert x["price"]==stored["ats_price"]
    assert x["line"]==line
    assert x["value"]==pytest.approx(abs(model-market))
    assert (team==home)==(model-market>=0)
    assert x["result"]==result
    assert p==before
    # Even conflicting model inputs cannot silently change the retained wager.
    p["summary"]["projected_margin"]=-model*10
    assert evaluate(p)["picks"]["spread"]["pick"]==stored["ats_pick"]


def test_missing_stored_pick_is_not_invented():
    p=dict(home_team="H",away_team="A",summary=dict(projected_margin=5),published_line=dict(spread=3))
    assert evaluate(p)["picks"]["spread"]["result"]=="pending"
    assert evaluate(p)["picks"]["spread"]["pick"]=="Stored pick unavailable"


def test_winner_devigged_paired_moneyline():
    p=dict(home_team="H",away_team="A",summary=dict(win_probability_home=.72),
           published_line=dict(home_moneyline=-200,away_moneyline=180))
    w=evaluate(p)["picks"]["winner"]
    assert w["model"]==.72
    assert w["market"]==pytest.approx((2/3)/((2/3)+(100/280)))


def test_newer_quote_cannot_replace_retained_entry_or_total_side():
    p=dict(home_team="SEA",away_team="ARI",
           summary=dict(projected_margin=.8,projected_total=40.3),
           published_line=dict(spread=8.5,total=39.5),
           grade=dict(ats_pick="ARI +12.5",ats_pick_team="ARI",
                      ats_edge=-11.7,ou_pick="Under 41.5"))
    picks=evaluate(p,dict(state="Final",home_score=17,away_score=3))["picks"]
    assert picks["spread"]["market_label"]=="SEA -12.5"
    assert picks["spread"]["value"]==pytest.approx(11.7)
    assert picks["spread"]["result"]=="L"
    assert picks["total"]["result"]=="W"
    assert picks["total"]["pick"]=="Under 41.5"
