"""As-of fourth-down and kicker curves with held-out pseudocount selection."""
from functools import lru_cache
import numpy as np
import pandas as pd
from src.pbp_sim.context_sources import sources,before,rate_profiles


@lru_cache(maxsize=64)
def policies(season,week):
    f=before(sources()["fourth"],season,week)
    parts=[]
    for year,g in f.groupby("season"):
        past=f.loc[f.season<year]
        if past.empty:continue
        counts=past.groupby("cell").go.agg(["sum","count"])
        curve=(counts["sum"]+20*past.go.mean())/(counts["count"]+20)
        g=g.copy();g["residual"]=g.go-g.cell.map(curve).fillna(past.go.mean());g["n"]=1.
        parts.append(g)
    go=rate_profiles(pd.concat(parts),"posteam","residual","n",season,week)
    k=before(sources()["kicks"],season,week)
    k["n"]=1.
    g=k.groupby(["season","week","kicker_player_id","distance_bin"],as_index=False)[["made","n"]].sum()
    g=g.sort_values(["season","week"]);scale=4.**(g.season-2018)
    for col in ("made","n"):
        v=g[col]*scale
        g["prior_"+col]=(v.groupby([g.kicker_player_id,g.distance_bin]).cumsum()-v)/scale
    league=g.groupby(["season","week","distance_bin"],as_index=False)[["made","n"]].sum().sort_values(["season","week"])
    ls=4.**(league.season-2018)
    for col in ("made","n"):
        v=league[col]*ls
        league["league_"+col]=(v.groupby(league.distance_bin).cumsum()-v)/ls
    g=g.merge(league[["season","week","distance_bin","league_made","league_n"]],
              on=["season","week","distance_bin"])
    g["base"]=g.league_made/g.league_n.replace(0,np.nan)
    valid=g.loc[g.season.between(2023,min(season-1,2025))&g.base.notna()]
    losses={a:float(np.average(((valid.prior_made+a*valid.base)/(valid.prior_n+a)-valid.made/valid.n)**2,
                weights=valid.n)) for a in (1.,5.,10.,30.,100.)} if len(valid) else {}
    alpha=min(losses,key=losses.get) if len(valid) else 10.
    k["w"]=np.power(.25,season-k.season);k["wm"]=k.w*k.made
    totals=k.groupby("distance_bin")[["wm","w"]].sum()
    curves=(totals.wm/totals.w).to_dict()
    player=k.groupby(["kicker_player_id","distance_bin"])[["wm","w"]].sum()
    identities=k.sort_values(["season","week","game_id"]).drop_duplicates("posteam",keep="last").set_index("posteam").kicker_player_id.to_dict()
    teams={}
    for team,identity in identities.items():
        curve={}
        counts={}
        for distance,prior in curves.items():
            row=player.loc[(identity,distance)] if (identity,distance) in player.index else pd.Series(dict(wm=0.,w=0.))
            curve[str(int(distance))]=float((row.wm+alpha*prior)/(row.w+alpha))
            counts[str(int(distance))]=float(row.w)
        teams[team]=dict(kicker_id=identity,fg_curve=curve,fg_counts=counts,fg_alpha=alpha,
            fg_league_curve={str(int(k)):float(v) for k,v in curves.items()},
            go_offset=float(go["values"].get(team,go["league"])),go_league=float(go["league"]),
            go_sample=float(go["counts"].get(team,0)),go_alpha=go["alpha"])
    return teams
