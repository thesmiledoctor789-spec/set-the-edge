import numpy as np
import pandas as pd
from src.pbp_sim.story_highlights import describe
from src.pbp_sim.story_selection import conditions
from src.pbp_sim.story_thread import FINE_PRINT,market_lines


def test_special_teams_yards_not_generic_gain():
    for event in ("punt","interception"):
        row=dict(event=event,yards=87,team="SF",yardline=40,down=4)
        assert "87" not in describe(row,[])
    assert "57-yard" in describe(dict(event="field_goal_missed",yards=87,team="SF",yardline=40,down=4),[])


def test_conditions_lift_and_family_filter():
    n=1000
    official=dict(summary=dict(home_team="SF",away_team="LV",win_probability_home=.8),players=[])
    joint=dict(teams=pd.DataFrame(dict(home_points=np.r_[np.ones(800)*20,np.zeros(200)],
               away_points=np.ones(n)*10,away_sacks=np.r_[np.ones(800)*4,np.zeros(200)])),players={})
    result=conditions(official,joint)
    assert len(result["conditions"])==1
    assert result["conditions"][0]["lift"]>=.08
    assert result["conditions"][0]["count"]>=200
    assert any("turnovers" in s for s in result["unavailable"])


def test_market_uses_current_line_and_half_pushes():
    story=dict(official=dict(summary=dict(consensus_spread=99,consensus_total=99),
        lean_distributions=dict(spread=dict(values=[0,3,7],counts=[2,2,6]),
                                total=dict(values=[40,44,48],counts=[2,2,6]))))
    spread,total,cover,over,devig=market_lines(story,dict(consensus_spread=3,consensus_total=44,
                                                     home_moneyline=-200,away_moneyline=170))
    assert (spread,total,cover,over)==(3,44,.7,.7)
    assert 0<devig<1
    assert "10,000 full-game simulations" in FINE_PRINT
