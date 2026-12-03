import copy
import json
import numpy as np
from src.pbp_sim import training,strength,context_sources,context_coverage,context_policy
from src.pbp_sim.core import simulate
from src.pbp_sim.recheck import acceptance


def test_acceptance_checks_each_threshold_and_fails_closed():
    w=dict(within_three=.8)
    h=dict(correlation=.81,slope_raw_on_reference=1.,point_bias=0.,
           passing_yard_bias=0.,rushing_yard_bias=0.)
    assert all(acceptance(w,h,True).values())
    for key,value in (("correlation",.8),("slope_raw_on_reference",.84),
                      ("point_bias",.51),("passing_yard_bias",5.1),("rushing_yard_bias",-5.1)):
        bad={**h,key:value}
        assert not all(acceptance(w,bad,True).values())
    assert not all(acceptance(w,{**h,"point_bias":np.nan},True).values())
    assert not all(acceptance(w,h,False).values())


def test_source_rate_profiles_do_not_use_target_week():
    frame=context_sources.sources()["qb"]
    before=context_sources.rate_profiles(frame,"player_id","completions","attempts",2025,9)
    changed=frame.copy()
    changed.loc[(changed.season>2025)|((changed.season==2025)&(changed.week>=9)),"completions"]=100000
    after=context_sources.rate_profiles(changed,"player_id","completions","attempts",2025,9)
    assert before==after


def test_kicker_curve_is_consumed_by_core():
    pack=json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    for team in ("SF","LV"):
        pack["teams"][team]["policy_context"]={"fg_curve":{str(i):0. for i in range(25)}}
    zero=simulate(pack,"SF","LV",sims=80)["draws"]
    for team in ("SF","LV"):
        pack["teams"][team]["policy_context"]["fg_curve"]={str(i):1. for i in range(25)}
    perfect=simulate(pack,"SF","LV",sims=80)["draws"]
    for side in ("home","away"):
        assert zero[side+"_fg_makes"].sum()==0
        assert perfect[side+"_fg_makes"].equals(perfect[side+"_fg_attempts"])
        assert perfect[side+"_fg_makes"].sum()>0


def test_every_context_feature_changes_fitted_outcomes():
    d=strength.dataset();model,_=strength.fit(d,2026,9)
    row=d[strength.FEATURES].tail(1).copy()
    baseline=model.predict(row)
    for feature in context_sources.CONTEXT_FEATURES:
        altered=row.copy()
        altered[feature]+=float(d[feature].std())
        assert np.max(np.abs(model.predict(altered)-baseline))>1e-9,feature


def test_historical_coverage_never_uses_current_upload(monkeypatch):
    # Existing historical fit is entirely keyed to pre-cutoff observations;
    # removing access to the current-upload read cannot affect a 2025 fit.
    import pandas as pd
    original=pd.read_csv
    def guarded(path,*args,**kwargs):
        if "coverage_profiles_2026" in str(path):
            raise AssertionError("future upload read")
        return original(path,*args,**kwargs)
    monkeypatch.setattr(pd,"read_csv",guarded)
    result=context_coverage.fitted(2025,1)
    assert set(result["mix"].index)==set(context_policy.policies(2025,1))
