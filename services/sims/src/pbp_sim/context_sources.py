"""Observed, game-dated context sources; no forecast-model targets."""
from functools import lru_cache
import numpy as np
import pandas as pd
from src.engine_coverage import narrow_pbp
from src.engine_intake import cached


@lru_cache(maxsize=1)
def sources():
    quarterbacks,pressure,throws,kicks,fourths,redzones,chains=[],[],[],[],[],[],[]
    for year in range(2018,2027):
        p=narrow_pbp(year,["season","week","game_id","season_type","posteam","defteam",
            "play_type","passer_player_id","rusher_player_id","qb_dropback","qb_scramble",
            "sack","complete_pass","interception","down","ydstogo","yardline_100",
            "field_goal_result","kick_distance","kicker_player_id",
            "rush_attempt","qb_kneel","pass_touchdown","rush_touchdown","yards_gained","two_point_attempt"])
        p=p.loc[p.season_type.eq("REG")&p.play_type.ne("no_play")&p.two_point_attempt.ne(1)].copy()
        db=p.loc[p.qb_dropback.eq(1)].copy()
        db["player_id"]=db.passer_player_id.fillna(db.rusher_player_id)
        db["attempts"]=(db.sack.ne(1)&db.qb_scramble.ne(1)).astype(int)
        q=db.groupby(["season","week","game_id","posteam","player_id"],as_index=False).agg(
            n=("qb_dropback","size"),attempts=("attempts","sum"),
            completions=("complete_pass","sum"),scrambles=("qb_scramble","sum"))
        quarterbacks.append(q.rename(columns={"posteam":"team"}))
        denominators=db.groupby(["game_id","posteam","defteam"],as_index=False).size().rename(columns={"size":"n"})
        pf=cached("pfr_pass",year)
        if not pf.empty:
            sums=pf.groupby(["game_id","team"],as_index=False)[["times_pressured","times_blitzed"]].sum(min_count=1)
            z=denominators.merge(sums,left_on=["game_id","posteam"],right_on=["game_id","team"])
            dates=p[["game_id","season","week"]].drop_duplicates()
            z=z.merge(dates,on="game_id")
            pressure.append(z)
        ng=cached("ngs_passing",year)
        if not ng.empty:
            ng=ng.loc[ng.season_type.eq("REG")&ng.week.gt(0)].copy()
            ng["ttt_sum"]=ng.avg_time_to_throw*ng.attempts
            throws.append(ng[["season","week","player_gsis_id","attempts","ttt_sum"]].rename(
                columns={"player_gsis_id":"player_id","attempts":"n"}))
        k=p.loc[p.play_type.eq("field_goal")&p.kicker_player_id.notna()&p.kick_distance.notna()].copy()
        k["distance_bin"]=(k.kick_distance//5).astype(int);k["made"]=k.field_goal_result.eq("made").astype(int)
        kicks.append(k[["season","week","game_id","posteam","kicker_player_id","distance_bin","made"]])
        f=p.loc[p.down.eq(4)&p.play_type.isin(["pass","run","punt","field_goal"])].copy()
        f["go"]=f.play_type.isin(["pass","run"]).astype(int)
        f["cell"]=np.digitize(f.ydstogo,[2,5,10])*5+np.digitize(f.yardline_100,[20,40,60,80])
        fourths.append(f[["season","week","game_id","posteam","cell","go"]])
        rz=p.loc[p.yardline_100.le(20)&(p.complete_pass.eq(1)|
                    (p.rush_attempt.eq(1)&p.qb_kneel.ne(1)))].copy()
        rz["cell"]=np.ceil(rz.yardline_100/5).astype(int)*8+rz.down.fillna(1).astype(int)*2+rz.complete_pass.eq(1).astype(int)
        rz["td"]=(rz.pass_touchdown.eq(1)|rz.rush_touchdown.eq(1)).astype(float)
        redzones.append(rz[["season","week","game_id","posteam","cell","td"]])
        ch=p.loc[p.yardline_100.gt(20)&p.down.notna()&p.ydstogo.notna()&
            (p.complete_pass.eq(1)|(p.rush_attempt.eq(1)&p.qb_kneel.ne(1)))].copy()
        ch["cell"]=ch.down.astype(int)*16+np.digitize(ch.ydstogo,[2,5,10])*4+(
            ch.yardline_100.le(50).astype(int)*2)+ch.complete_pass.eq(1).astype(int)
        ch["success"]=ch.yards_gained.ge(np.minimum(ch.ydstogo,ch.yardline_100)).astype(float)
        chains.append(ch[["season","week","game_id","posteam","cell","success"]])
    rz=pd.concat(redzones,ignore_index=True);residuals=[]
    for year,g in rz.groupby("season"):
        past=rz.loc[rz.season<year]
        if past.empty:continue
        bins=past.groupby("cell").td.agg(["sum","count"])
        expected=(bins["sum"]+20*past.td.mean())/(bins["count"]+20)
        g=g.copy();g["residual"]=g.td-g.cell.map(expected).fillna(past.td.mean())
        residuals.append(g)
    rz=pd.concat(residuals).groupby(["game_id","posteam"],as_index=False).agg(
        rz_td_residual=("residual","mean"),rz_opportunities=("residual","size"),rz_td_rate=("td","mean"))
    ch=pd.concat(chains,ignore_index=True);residuals=[]
    for year,g in ch.groupby("season"):
        past=ch.loc[ch.season<year]
        if past.empty:continue
        bins=past.groupby("cell").success.agg(["sum","count"])
        expected=(bins["sum"]+20*past.success.mean())/(bins["count"]+20)
        g=g.copy();g["residual"]=g.success-g.cell.map(expected).fillna(past.success.mean())
        residuals.append(g)
    ch=pd.concat(residuals).groupby(["game_id","posteam"],as_index=False).agg(
        chain_residual=("residual","mean"),chain_opportunities=("residual","size"),chain_rate=("success","mean"))
    return dict(qb=pd.concat(quarterbacks,ignore_index=True),
        pressure=pd.concat(pressure,ignore_index=True),ttt=pd.concat(throws,ignore_index=True),
        kicks=pd.concat(kicks,ignore_index=True),fourth=pd.concat(fourths,ignore_index=True),
        redzone=rz.rename(columns={"posteam":"team"}),chains=ch.rename(columns={"posteam":"team"}))


def before(frame,season,week):
    return frame.loc[(frame.season<season)|((frame.season==season)&(frame.week<week))].copy()


def rate_profiles(frame,entity,numerator,denominator,season,week):
    """Select pseudocount by chronological opportunity-weighted prediction loss."""
    d=before(frame,season,week).dropna(subset=[entity,numerator,denominator])
    g=d.groupby(["season","week",entity],as_index=False)[[numerator,denominator]].sum()
    g=g.sort_values(["season","week"])
    scale=4.**(g.season-2018)
    for key in (numerator,denominator):
        v=g[key]*scale
        g["prior_"+key]=(v.groupby(g[entity]).cumsum()-v)/scale
    league={year:g.loc[g.season<year,numerator].sum()/g.loc[g.season<year,denominator].sum()
            for year in range(2019,2027) if g.loc[g.season<year,denominator].sum()>0}
    valid=g.loc[g.season.between(2023,min(season-1,2025))&g[denominator].gt(0)]
    loss={}
    for a in (1.,10.,30.,100.,300.):
        pred=(valid["prior_"+numerator]+a*valid.season.map(league))/(valid["prior_"+denominator]+a)
        loss[a]=float(np.average((pred-valid[numerator]/valid[denominator])**2,weights=valid[denominator])) if len(valid) else None
    if len(valid):
        alpha=min(loss,key=loss.get)
    else:
        # Warm-up seasons precede the requested tuning folds. Estimate an
        # empirical prior from between-entity dispersion, not future labels.
        pooled=g.groupby(entity)[[numerator,denominator]].sum()
        rates=pooled[numerator]/pooled[denominator].clip(lower=1)
        variance=max(float(rates.var()),1e-6)
        alpha=float(np.clip(float(rates.mean()**2)/variance,1,300))
    w=np.power(.25,season-g.season)
    sums=(g[[numerator,denominator]].multiply(w,axis=0)).groupby(g[entity]).sum()
    baseline=float(g[numerator].sum()/g[denominator].sum())
    values=(sums[numerator]+alpha*baseline)/(sums[denominator]+alpha)
    return dict(values=values.to_dict(),counts=sums[denominator].to_dict(),
                league=baseline,alpha=alpha,losses=loss)


@lru_cache(maxsize=256)
def profiles(season,week):
    data=sources()
    result={}
    for name,source,entity,num,den in (
        ("qb_completion","qb","player_id","completions","attempts"),
        ("qb_scramble","qb","player_id","scrambles","n"),
        ("qb_ttt","ttt","player_id","ttt_sum","n"),
        ("off_pressure","pressure","posteam","times_pressured","n"),
        ("def_pressure","pressure","defteam","times_pressured","n"),
        ("def_blitz","pressure","defteam","times_blitzed","n")):
        result[name]=rate_profiles(data[source],entity,num,den,season,week)
    return result


CONTEXT_FEATURES=["qb_completion","qb_scramble","qb_ttt","off_pressure",
                  "def_pressure","def_blitz","missing_OL","missing_EDGE","missing_IDL"]


@lru_cache(maxsize=1)
def availability_history():
    from src.publish_model import load_model
    from pathlib import Path
    from unittest.mock import patch
    import threading
    from src import availability,config
    if threading.current_thread() is not threading.main_thread():
        raise RuntimeError("Context preparation is offline-only")
    columns=["game_id","team","own_OL","opp_EDGE","opp_IDL"]
    bundle=load_model()
    old=bundle["effects"].teams[columns].drop_duplicates(["game_id","team"]).copy()
    # Reconstruct only missing completed current-season unit snapshots. Do not
    # refit official coefficients or alter their saved source-metadata output.
    observed=sources()["pressure"].loc[lambda x:x.season.eq(config.CURRENT_SEASON)]
    present=set(zip(old.game_id,old.team))
    missing=observed.loc[[(g,t) not in present or w>=bundle["week"]
                         for g,t,w in zip(observed.game_id,observed.posteam,observed.week)]]
    if missing.empty:return old
    private=config.PROJECT_ROOT/"generated-artifacts/pbp-context"
    private.mkdir(parents=True,exist_ok=True)
    loader=availability.load_dataset
    def cached_loader(*args,**kwargs):
        kwargs["refresh_current"]=False
        return loader(*args,**kwargs)
    with patch.object(config,"PROCESSED_DIR",private),patch.object(availability,"load_dataset",cached_loader):
        layer=availability.load_availability()
    rows=[]
    for r in missing.itertuples():
        own=layer.snapshot(r.season,r.week,r.posteam,historical=True).groupby("unit").missing_index.sum()
        opp=layer.snapshot(r.season,r.week,r.defteam,historical=True).groupby("unit").missing_index.sum()
        rows.append(dict(game_id=r.game_id,team=r.posteam,own_OL=sum(own.get(u,0.) for u in ("OT","OG","C")),
                         opp_EDGE=opp.get("EDGE",0.),opp_IDL=opp.get("IDL",0.)))
    replaced=set((r["game_id"],r["team"]) for r in rows)
    old=old.loc[[(g,t) not in replaced for g,t in zip(old.game_id,old.team)]]
    return pd.concat([old,pd.DataFrame(rows)],ignore_index=True)


def inputs(season,week,team,opponent,qb_id,units):
    rates=profiles(int(season),int(week))
    values,provenance={},{}
    for name,p in rates.items():
        identity=qb_id if name.startswith("qb_") else team if name=="off_pressure" else opponent
        values[name]=float(p["values"].get(identity,p["league"]))
        provenance[name]=dict(value=values[name],league=p["league"],
            sample_size=float(p["counts"].get(identity,0)),prior_strength=p["alpha"],
            status="used" if identity in p["values"] else "used: cold-start league prior")
    for name,source in (("missing_OL","own_OL"),("missing_EDGE","opp_EDGE"),("missing_IDL","opp_IDL")):
        values[name]=float(units[source])
        provenance[name]=dict(value=values[name],league=0.,status="used",
                              source="Phase 8 missing-unit index")
    return values,provenance


def enrich(frame):
    """Join observed labels and strictly pre-week contextual features."""
    q=sources()["qb"].groupby(["game_id","team"],as_index=False)[["n","completions","scrambles"]].sum()
    q["completion_rate"]=q.completions/q.n
    q["scramble_rate"]=q.scrambles/q.n
    pr=sources()["pressure"].copy()
    pr["pressure_rate"]=pr.times_pressured/pr.n
    pr=pr.rename(columns={"posteam":"team_name"})
    d=frame.merge(q[["game_id","team","n","completion_rate","scramble_rate"]].rename(
        columns={"n":"observed_dropbacks"}),on=["game_id","team"])
    d=d.merge(pr[["game_id","team_name","pressure_rate"]],left_on=["game_id","team"],right_on=["game_id","team_name"])
    d=d.merge(availability_history(),on=["game_id","team"],suffixes=("","_availability"))
    d=d.merge(sources()["redzone"],on=["game_id","team"],how="left")
    d=d.merge(sources()["chains"],on=["game_id","team"],how="left")
    columns=["rz_td_residual","rz_opportunities","rz_td_rate","chain_residual","chain_opportunities","chain_rate"]
    d[columns]=d[columns].fillna(0)
    # At least one complete source season is needed for warm-up priors.
    first=max(int(sources()[k].season.min()) for k in ("qb","pressure","ttt"))
    d=d.loc[d.season.gt(first)].copy()
    records=[]
    for row in d.itertuples():
        opponent=row.away_team if row.team==row.home_team else row.home_team
        values,_=inputs(row.season,row.week,row.team,opponent,row.qb_id,
                       dict(own_OL=row.own_OL,opp_EDGE=row.opp_EDGE,opp_IDL=row.opp_IDL))
        records.append(values)
    return pd.concat([d.reset_index(drop=True),pd.DataFrame(records)],axis=1)
