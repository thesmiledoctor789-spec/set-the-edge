from datetime import datetime, timezone
import pandas as pd
import pytest
from src.official_public import evaluate
from src.official_props import plan


def game(**changes):
    return dict(game_id="2026_09_JAX_BAL",season=2026,week=9,home_team="BAL",away_team="JAX",
                kickoff="2026-11-06T01:15:00Z",published_at="2026-11-05T12:00:00Z",
                tier="Unlocked",summary={"projected_margin":-7.2,"projected_total":42.8,
                                        "win_probability_home":.3},
                locked_pick={"ats_pick":"BAL +10.5","ats_pick_team":"BAL","ats_handicap":10.5,
                             "ou_pick":"Over 39.5"},
                published_line={"spread":-10.5,"total":39.5},**changes)


def test_all_three_public_picks_and_team_signs():
    p=evaluate(game(),dict(state="Final",home_score=10,away_score=33))
    assert p["eligible"]
    assert p["picks"]["winner"]["pick"]=="JAX"
    assert p["picks"]["winner"]["result"]=="W"
    assert p["picks"]["spread"]["pick"]=="BAL +10.5"
    assert p["picks"]["spread"]["model"]==7.2
    assert p["picks"]["spread"]["market"]==10.5
    assert p["picks"]["spread"]["result"]=="L"
    assert p["picks"]["total"]["pick"]=="Over 39.5"
    assert p["picks"]["total"]["result"]=="W"


def test_close_picks_count_and_pushes_are_not_losses():
    g=game();g["summary"].update(projected_margin=-3,projected_total=40.1)
    g["published_line"].update(spread=-3,total=40)
    g["locked_pick"].update(ats_pick="BAL +3",ats_handicap=3,ou_pick="Over 40")
    p=evaluate(g,dict(state="Final",home_score=17,away_score=20))
    assert p["picks"]["spread"]["tag"]=="close"
    assert p["picks"]["spread"]["result"]=="P"
    assert p["picks"]["total"]["result"]=="L"


def test_no_live_grading_or_backdated_official_record():
    g=game()
    assert all(p["result"]=="pending" for p in evaluate(g,dict(state="Live",home_score=10,away_score=33))["picks"].values())
    assert not evaluate(g,published_at=g["kickoff"])["eligible"]
    g["week"]=8
    assert not evaluate(g)["eligible"]
    g["week"]=9;g["tier"]="Retro"
    assert not evaluate(g)["eligible"]


def test_slate_allocation_and_unusual_slates_keep_twenty():
    games=[dict(game_id=str(i),kickoff=ko) for i,ko in enumerate(
        ["2026-11-06T01:15:00Z"]+["2026-11-08T18:00:00Z"]*12+["2026-11-10T01:15:00Z"])]
    normal=plan(games)
    assert [s["starter_slots"] for s in normal]==[1,8,1]
    games.append(dict(game_id="extra",kickoff="2026-11-07T18:00:00Z"))
    unusual=plan(games)
    assert sum(s["starter_slots"] for s in unusual)==10
    assert sum(s["backup_slots"] for s in unusual)==0          # backups are no longer picked (Nov 28 2026)
    assert all(pd.Timestamp(s["first_kickoff"])-pd.Timestamp(s["auto_publish_at"])==pd.Timedelta(hours=1) for s in unusual)
    with pytest.raises(ValueError): plan(games,{"thursday":-1,"sunday":8,"monday":1})
