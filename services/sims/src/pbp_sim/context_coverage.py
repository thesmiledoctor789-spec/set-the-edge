"""Pre-cutoff man/zone mixtures and receiver-by-coverage yardage adjustments."""
from functools import lru_cache
import numpy as np
import pandas as pd
from src.engine_coverage import narrow_pbp
from src.engine_intake import cached,join_charting
from src.pbp_sim.context_sources import before
from src import config


@lru_cache(maxsize=1)
def observations():
    parts=[]
    for year in range(2022,2026):
        p=narrow_pbp(year,["game_id","play_id","season","week","season_type","posteam","defteam",
                           "qb_dropback","receiver_player_id","passer_player_id","yards_gained","play_type",
                           "sack","qb_scramble","two_point_attempt"])
        p=p.loc[p.season_type.eq("REG")&p.qb_dropback.eq(1)&p.play_type.ne("no_play")&p.two_point_attempt.ne(1)]
        c=cached("participation",year)
        c=c[["nflverse_game_id","play_id","defense_man_zone_type"]]
        p=join_charting(p,c,"part")
        value=p["part__defense_man_zone_type"]
        p=p.loc[value.notna()].copy()
        value=value.loc[p.index].str.upper()
        p["coverage"]=np.where(value.str.contains("MAN"),"man",
                              np.where(value.str.contains("ZONE"),"zone","other"))
        parts.append(p)
    return pd.concat(parts,ignore_index=True)


@lru_cache(maxsize=64)
def fitted(season,week,role="receiver"):
    p=before(observations(),season,week)
    p["w"]=np.power(.25,season-p.season)
    defense=p.groupby(["defteam","coverage"]).w.sum().unstack(fill_value=0)
    league=defense.sum()/defense.sum().sum()
    mix=(defense+50*league)/(defense.sum(axis=1)+50).to_numpy()[:,None]
    if season==2026 and week>=9:
        current=pd.read_csv(config.PROCESSED_DIR/"engine_audit/season_2026_before_week_09/coverage_profiles_2026.csv")
        # This particular private upload is a Week 9 input, never a historical
        # Week 1–8 or 2025 observation.
        for row in current.itertuples():
            mix.loc[row.team,"man"]=row.blended_2026_man_rate
            mix.loc[row.team,"zone"]=row.blended_2026_zone_rate
            mix.loc[row.team,"other"]=1-row.blended_2026_man_rate-row.blended_2026_zone_rate
    if role=="quarterback":
        r=p.loc[p.passer_player_id.notna()&p.sack.ne(1)&p.qb_scramble.ne(1)].copy()
        r["receiver_player_id"]=r.passer_player_id
    else:
        r=p.loc[p.receiver_player_id.notna()].copy()
    r["n"]=1.
    g=r.groupby(["season","week","receiver_player_id","coverage"],as_index=False).agg(n=("n","sum"),y=("yards_gained","sum"))
    g=g.sort_values(["season","week"]);scale=4.**(g.season-2022)
    for col in ("n","y"):
        v=g[col]*scale
        g["prior_"+col]=(v.groupby([g.receiver_player_id,g.coverage]).cumsum()-v)/scale
    own=g.groupby(["season","week","receiver_player_id"],as_index=False)[["n","y"]].sum().sort_values(["season","week"])
    sc=4.**(own.season-2022)
    for col in ("n","y"):
        v=own[col]*sc
        own["own_"+col]=(v.groupby(own.receiver_player_id).cumsum()-v)/sc
    lg=own.groupby(["season","week"],as_index=False)[["n","y"]].sum().sort_values(["season","week"])
    sc=4.**(lg.season-2022)
    for col in ("n","y"):
        v=lg[col]*sc;lg["league_"+col]=(v.cumsum()-v)/sc
    own=own.merge(lg[["season","week","league_n","league_y"]],on=["season","week"])
    own["base"]=(own.own_y+10*own.league_y/own.league_n.replace(0,np.nan))/(own.own_n+10)
    g=g.merge(own[["season","week","receiver_player_id","base"]],on=["season","week","receiver_player_id"])
    valid=g.loc[g.season.between(2023,min(season-1,2025))&g.base.notna()]
    loss={a:float(np.average(((valid.prior_y+a*valid.base)/(valid.prior_n+a)-valid.y/valid.n)**2,
                             weights=valid.n)) for a in (10.,30.,100.,200.,500.)}
    alpha=min(loss,key=loss.get)
    r["wy"]=r.yards_gained*r.w
    overall=r.groupby("receiver_player_id")[["wy","w"]].sum()
    overall_mean=(overall.wy+10*r.wy.sum()/r.w.sum())/(overall.w+10)
    by=r.groupby(["receiver_player_id","coverage"])[["wy","w"]].sum()
    effects={}
    for (pid,cov),row in by.iterrows():
        base=overall_mean[pid]
        effects[(pid,cov)]=float(((row.wy+alpha*base)/(row.w+alpha))/max(base,.1))
    return dict(mix=mix,league=league,effects=effects,alpha=alpha,losses=loss)


def apply(pack,team,opponent,season,week):
    f=fitted(season,week);mix=f["mix"].loc[opponent]
    t=pack["teams"][team];profile=t.get("personnel",{}).get("receiver")
    qb=fitted(season,week,"quarterback");pid=t.get("qb_id")
    qb_factor=sum(float(mix.get(c,0))*qb["effects"].get((pid,c),1.) for c in ("man","zone","other"))
    factor=1.
    if profile:
        ratios=[]
        for pid in profile["ids"]:
            ratios.append(sum(float(mix.get(c,0))*f["effects"].get((pid,c),1.) for c in ("man","zone","other")))
        ratios=np.array(ratios);shares=np.asarray(profile["shares"]);means=np.asarray(profile["means"])
        factor=float(shares@(means*ratios)/max(shares@means,.1))
        profile["means"]=(means*ratios).tolist()
    t["coverage_context"]=dict(mix=mix.to_dict(),league=f["league"].to_dict(),
        efficiency_factor=qb_factor,receiver_factor=factor,alpha=f["alpha"],qb_alpha=qb["alpha"],
        qb_split_available=any(k[0]==pid for k in qb["effects"]),
        label="2022–2025 coverage data, restricted before forecast cutoff")
