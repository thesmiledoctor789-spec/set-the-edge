"""Past-only unknown availability for original-model comparators."""
import numpy as np
import pandas as pd
from src.availability import MODEL_UNITS
from src.pbp_sim.actual_validation import scenarios


def expected(game,history,effects):
    rows=pd.DataFrame([dict(team=t) for t in (game.home_team,game.away_team)])
    table=effects.teams.drop_duplicates(["game_id","team"]).set_index(["game_id","team"])
    vectors={t:[] for t in rows.team};frames=[]
    for scenario in scenarios(rows,history,game,1102):
        own={};opposing={}
        for row in scenario.itertuples():
            a=table.loc[(row.availability_own_game,row.team)]
            # The sampled defensive row is an opponent's offensive team row.
            b=effects.teams.loc[effects.teams.game_id.eq(row.availability_def_game)]
            opponent=game.away_team if row.team==game.home_team else game.home_team
            b=b.loc[b.team.ne(opponent)].iloc[0]
            own[row.team]={u:float(a["own_"+u]) for u in MODEL_UNITS}
            own[row.team]["cb1_out"]=float(a.cb1_out)
            opposing[row.team]={u:float(b["opp_"+u]) for u in MODEL_UNITS}
        for team,opp in ((game.home_team,game.away_team),(game.away_team,game.home_team)):
            for unit in ("EDGE","IDL"):own[team][unit]=opposing[opp][unit]
        frame=[]
        for team,opp in ((game.home_team,game.away_team),(game.away_team,game.home_team)):
            vectors[team].append(own[team])
            frame.append(dict(team=team,**{"own_"+u:own[team][u] for u in MODEL_UNITS},
                              **{"opp_"+u:own[opp][u] for u in MODEL_UNITS}))
        frames.append(pd.DataFrame(frame).set_index("team"))
    mean=sum(frames)/len(frames)
    f=pd.DataFrame([{**{"difference_"+u:mean.loc[game.home_team,"own_"+u]-mean.loc[game.home_team,"opp_"+u] for u in MODEL_UNITS},
                     **{"sum_"+u:mean.loc[game.home_team,"own_"+u]+mean.loc[game.home_team,"opp_"+u] for u in MODEL_UNITS}}])
    adjustments={key:float(effects.model(int(game.season),key).predict(f)[0]) for key in ("margin","total")}
    units={t:pd.DataFrame(v).mean().to_dict() for t,v in vectors.items()}
    return mean,adjustments,units


class PriorLayer:
    def __init__(self,original,season,week,units):
        self.original,self.season,self.week,self.units=original,season,week,units

    def indices(self,season,week,team,**kwargs):
        if (season,week)==(self.season,self.week):return self.units[team]
        return self.original.indices(season,week,team,**kwargs)

    def __getattr__(self,name):return getattr(self.original,name)
