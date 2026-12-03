"""2025-only dispersion fitting. Never reads 2026 evaluation outcomes."""
import json
import numpy as np
import pandas as pd
from scipy.special import betaln
from src.pbp_sim import personnel
from src.pbp_sim.actual_validation import OUT
from src.pbp_sim.flow_training import FLOW_OUT


def fit():
    history=personnel.history()
    observations={role:[] for role in ("receiver","rusher")}
    for week in range(1,19):
        profiles,_=personnel.profiles(history,2025,week)
        actual=history.loc[history.season.eq(2025)&history.week.eq(week)]
        for (team,role),group in actual.groupby(["team","role"]):
            profile=profiles.get(team,{}).get(role)
            if not profile:continue
            expected=pd.DataFrame({"player_id":profile["ids"],"q":profile["shares"]}).groupby("player_id").q.sum()
            counts=group.groupby("player_id").n.sum();n=float(counts.sum())
            for pid,q in expected.items():
                if 1e-5<q<1-1e-5:observations[role].append((q,float(counts.get(pid,0)),n))
    concentrations={}
    losses={}
    for role,values in observations.items():
        q,k,n=np.array(values).T
        candidates={}
        for alpha in (5.,10.,20.,40.,80.,160.,320.,1000.):
            candidates[alpha]=float(-np.mean(betaln(k+q*alpha,n-k+(1-q)*alpha)-betaln(q*alpha,(1-q)*alpha)))
        concentrations[role]=min(candidates,key=candidates.get);losses[role]=candidates
    old=pd.read_csv(OUT/"player_games.csv")
    old=old.loc[old.season.eq(2025)&old.engine_median.notna()]
    sigmas={};inflation={}
    for name,mask in (("QB",old.role.eq("QB")&old.stat.eq("passing_yards")),
                      ("receiver",old.stat.eq("receiving_yards")),
                      ("rusher",old.role.str.startswith("RB")&old.stat.eq("rushing_yards"))):
        d=old.loc[mask].copy()
        half=np.where(d.actual>=d.engine_median,d.engine_p90-d.engine_median,d.engine_median-d.engine_p10)
        scale=float(np.quantile(np.abs(d.actual-d.engine_median)/np.maximum(half,1),.8))
        # Additional mean-one multiplicative game noise; no point/score targets.
        relative=float(np.median(half/np.maximum(d.engine_median,10)))
        sigmas[name]=float(np.sqrt(max(0,scale**2-1))*relative/1.2815515655)
        inflation[name]=scale
    result=dict(concentrations=concentrations,likelihood_losses=losses,
                efficiency_sigmas=sigmas,interval_inflation_diagnostic=inflation,
                tuning_season=2025,check_season=2026)
    path=FLOW_OUT/"flow_parameters.json";bundle=json.loads(path.read_text())
    bundle["player_dispersion"]=result;path.write_text(json.dumps(bundle))
    print(json.dumps(result),flush=True)


def refine_qb():
    """One 2025-only interval calibration pass; keep centers unchanged."""
    data=pd.read_csv(FLOW_OUT/"2025/players.csv")
    d=data.loc[data.variant.eq("after")&data.role.eq("QB")&data.stat.eq("passing_yards")&data["median"].notna()]
    half=np.where(d.actual>=d["median"],d.p90-d["median"],d["median"]-d.p10)
    scale=float(np.quantile(np.abs(d.actual-d["median"])/np.maximum(half,1),.8))
    relative=float(np.median(half/np.maximum(d["median"],10)))
    path=FLOW_OUT/"flow_parameters.json";bundle=json.loads(path.read_text())
    dispersion=bundle["player_dispersion"];old=dispersion["efficiency_sigmas"]["QB"]
    new=float(np.sqrt(old**2+max(0,scale**2-1)*(relative/1.2815515655)**2))
    dispersion["efficiency_sigmas"]["QB"]=new
    dispersion["qb_2025_calibration"]=dict(n=len(d),width_factor=scale,old_sigma=old,new_sigma=new)
    path.write_text(json.dumps(bundle));print(dispersion["qb_2025_calibration"],flush=True)


if __name__=="__main__":fit()
