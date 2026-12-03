import copy
import json
import numpy as np
import pandas as pd
from src.pbp_sim import strength, training
from src.pbp_sim.core import simulate


def test_features_never_include_reference_predictions_or_points():
    assert all("predicted" not in x and "projected" not in x and "points" not in x
               for x in strength.FEATURES)


def test_strength_changes_raw_outcomes_without_mutation():
    pack=json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    original=copy.deepcopy(pack)
    raw=simulate(pack,"SF","LV",sims=200,seed=3)
    pack["teams"]["SF"]["strength"]=dict(pass_gain=10.,rush_gain=6.,sack_rate=.02,int_rate=.01,pace=64.)
    pack["teams"]["LV"]["strength"]=dict(pass_gain=4.,rush_gain=3.,sack_rate=.10,int_rate=.04,pace=64.)
    changed=simulate(pack,"SF","LV",sims=200,seed=3)
    assert changed["draws"].home_points.mean()>raw["draws"].home_points.mean()
    assert changed["draws"].away_points.mean()<raw["draws"].away_points.mean()
    assert original["teams"]["SF"].get("strength") is None


def test_2025_tuning_excludes_2025_validation_labels():
    d=strength.dataset()
    model,meta=strength.fit(d,2025,2)
    assert meta["tuning_seasons"]==[2023,2024]
    assert meta["max_week"]==1
    modified=d.copy()
    modified.loc[(modified.season>2025)|((modified.season==2025)&(modified.week>=2)),strength.OUTCOMES]=9999
    other,_=strength.fit(modified,2025,2)
    assert np.allclose(model.predict(d[strength.FEATURES].head()),other.predict(d[strength.FEATURES].head()))


def test_personnel_shrinkage_is_tuned_and_excludes_future(monkeypatch):
    from src.pbp_sim import personnel
    roster=pd.DataFrame(dict(week=[1,1],gsis_id=["a","b"],team=["BAL","LV"],position=["WR","WR"]))
    monkeypatch.setattr(personnel,"cached",lambda *args:roster)
    rows=[dict(season=y,week=w,game_id=f"{y}_{w}",team=t,player_id=p,
               role="receiver",direction="target",n=10,yards=value)
          for y in (2022,2023,2024,2025) for w in (1,2,3)
          for t,p,value in (("BAL","a",100),("LV","b",10))]
    data=pd.DataFrame(rows)
    first,meta=personnel.profiles(data,2025,1)
    assert meta["receiver"]["alpha"]==1.
    data.loc[data.season.eq(2025),"yards"]=100000
    other,_=personnel.profiles(data,2025,1)
    assert first==other
