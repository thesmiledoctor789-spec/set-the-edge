"""Sample-size shrinkage selected on chronological player outcome predictions."""
import numpy as np
import pandas as pd
from src.engine_coverage import narrow_pbp
from src.engine_intake import cached


def history():
    parts=[]
    for year in range(2022,2027):
        p=narrow_pbp(year,["season","week","game_id","season_type","posteam",
            "receiver_player_id","rusher_player_id","yards_gained","run_location",
            "complete_pass","pass_attempt","rush_attempt","qb_scramble","qb_kneel","play_type"])
        p=p.loc[p.season_type.eq("REG") & p.play_type.ne("no_play")]
        for role,idcol,mask in (
            ("receiver","receiver_player_id",p.pass_attempt.eq(1)),
            ("rusher","rusher_player_id",p.rush_attempt.eq(1)&p.qb_scramble.ne(1)&p.qb_kneel.ne(1))):
            s=p.loc[mask & p[idcol].notna()].copy()
            s["direction"]=s.run_location.fillna("unknown") if role=="rusher" else "target"
            g=s.groupby(["season","week","game_id","posteam",idcol,"direction"],as_index=False).agg(
                n=("yards_gained","size"),yards=("yards_gained","sum"))
            g=g.rename(columns={idcol:"player_id","posteam":"team"});g["role"]=role
            parts.append(g)
    return pd.concat(parts,ignore_index=True)


def profiles(data,season,week):
    d=data.loc[(data.season<season)|((data.season==season)&(data.week<week))].copy()
    results,settings={},{}
    roster=cached("weekly_rosters",season)
    roster=roster.loc[roster.week.lt(week)]
    if roster.empty:
        roster=cached("weekly_rosters",season-1)
    roster=roster.sort_values("week").drop_duplicates("gsis_id",keep="last")
    eligible={r.gsis_id:(r.team,r.position) for r in roster.itertuples()}
    for role,g in d.groupby("role"):
        g=g.sort_values(["season","week","game_id"])
        scale=4.**(g.season-2022)
        for col in ("n","yards"):
            weighted=g[col]*scale
            g["prior_"+col]=(weighted.groupby([g.player_id,g.direction]).cumsum()-weighted)/scale
        league_by_year={year:g.loc[g.season<year,"yards"].sum()/g.loc[g.season<year,"n"].sum()
                        for year in range(2023,2027) if (g.season<year).any()}
        valid=g.loc[g.season.between(2023,min(season-1,2025))].copy()
        valid["league"]=valid.season.map(league_by_year)
        losses={}
        for alpha in (1.,10.,30.,100.,300.):
            pred=(valid.prior_yards+alpha*valid.league)/(valid.prior_n+alpha)
            losses[alpha]=float(np.average((pred-valid.yards/valid.n)**2,weights=valid.n))
        alpha=min(losses,key=losses.get)
        league=float(g.yards.sum()/g.n.sum())
        g["w"]=np.power(.25,season-g.season)
        g["wn"]=g.n*g.w;g["wy"]=g.yards*g.w
        latest=g.drop_duplicates("player_id",keep="last").set_index("player_id").team.to_dict()
        agg=g.groupby(["player_id","direction"],as_index=False)[["wn","wy"]].sum()
        agg["team"]=agg.player_id.map(latest)
        positions={"WR","TE","RB","FB"} if role=="receiver" else {"QB","WR","TE","RB","FB"}
        agg=agg.loc[[pid in eligible and eligible[pid][0]==team and eligible[pid][1] in positions
                     for pid,team in zip(agg.player_id,agg.team)]]
        agg["mean"]=(agg.wy+alpha*league)/(agg.wn+alpha)
        for team,group in agg.groupby("team"):
            shares=group.wn/group.wn.sum()
            results.setdefault(team,{})[role]=dict(
                ids=group.player_id.tolist(),directions=group.direction.tolist(),
                shares=shares.tolist(),means=group["mean"].tolist(),
                sample_sizes=group.wn.tolist(),league_mean=league,alpha=alpha)
        settings[role]=dict(alpha=alpha,validation_losses=losses,
                           tuning_seasons=[int(x) for x in sorted(valid.season.unique())])
    return results,settings
