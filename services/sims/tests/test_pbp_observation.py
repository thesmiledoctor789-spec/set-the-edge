import json
import pandas as pd
from src.pbp_sim.core import simulate
from src.pbp_sim.training import DIRECTORY
from src.pbp_sim.actual_validation import scenarios


def test_observation_does_not_change_draws():
    pack=json.loads((DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    names=list(pack["teams"])[:2]
    plain=simulate(pack,*names,sims=64,seed=19)
    observed=simulate(pack,*names,sims=64,seed=19,collect_players=True)
    pd.testing.assert_frame_equal(plain["draws"],observed["draws"])
    pd.testing.assert_frame_equal(plain["play_log"],observed["play_log"])


def test_unknown_scenarios_never_use_target_game():
    history=pd.DataFrame([
        dict(season=2025,week=8,team=t,home_team="A",away_team="B",missing_OL=1.,
             missing_EDGE=2.,missing_IDL=3.) for t in ("A","B")]+[
        dict(season=2025,week=9,team=t,home_team="A",away_team="B",missing_OL=999.,
             missing_EDGE=999.,missing_IDL=999.) for t in ("A","B")])
    game=pd.Series(dict(season=2025,week=9,home_team="A",away_team="B"))
    rows=pd.DataFrame([dict(team=t,missing_OL=float("nan"),missing_EDGE=float("nan"),
                           missing_IDL=float("nan")) for t in ("A","B")])
    for frame in scenarios(rows,history,game,17):
        assert frame.missing_OL.eq(1).all()
        assert frame.missing_EDGE.eq(2).all()
        assert frame.missing_IDL.eq(3).all()
    assert rows.missing_OL.isna().all()
