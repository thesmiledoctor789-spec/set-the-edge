"""One bounded mechanics fit; score targets are deliberately unavailable."""
import json
import numpy as np
import pandas as pd
from src.engine_coverage import narrow_pbp
from src.pbp_sim.flow_training import FLOW_OUT, fourth_cell, clock_key


def fine_cell(distance, field, margin, seconds):
    return (np.digitize(distance,[1.5,3.5,6.5,10.5])*600+
            (np.asarray(field)//5).astype(int).clip(0,19)*30+
            np.digitize(margin,[-8,-3,0,3,8])*5+np.digitize(seconds,[30,120,300,900]))


def observations():
    columns="""game_id play_id season season_type posteam drive play_type down ydstogo
    yardline_100 score_differential game_seconds_remaining qtr yards_gained
    complete_pass qb_scramble sack out_of_bounds touchdown first_down
    field_goal_result kick_distance interception fumble_lost two_point_attempt
    posteam_timeouts_remaining defteam_timeouts_remaining no_huddle""".split()
    p=pd.concat([narrow_pbp(y,columns) for y in range(2019,2026)],ignore_index=True)
    return p.loc[p.season_type.eq("REG")].sort_values(["game_id","play_id"])


def fit():
    path=FLOW_OUT/"flow_parameters.json"
    b=json.loads(path.read_text());p=observations()
    live=p.loc[p.play_type.isin(["run","pass","qb_kneel","qb_spike","punt","field_goal"])&
               p.two_point_attempt.ne(1)].copy()
    half=np.where(live.game_seconds_remaining>1800,live.game_seconds_remaining-1800,live.game_seconds_remaining)
    a=live.loc[live.down.eq(4)&live.yardline_100.notna()&live.ydstogo.notna()].copy()
    seconds=np.where(a.game_seconds_remaining>1800,a.game_seconds_remaining-1800,a.game_seconds_remaining)
    a["cell"]=fine_cell(a.ydstogo,a.yardline_100,a.score_differential.fillna(0),seconds)
    a["action"]=np.select([a.play_type.eq("field_goal"),a.play_type.eq("punt")],[1,2],default=0)
    # Fine field-position parent preserves distance, then shrinks sparse game states.
    def estimate(frame,alpha):
        counts=np.zeros((3000,3));np.add.at(counts,(frame.cell,frame.action),1)
        parent=counts.reshape(100,30,3).sum(axis=1)
        global_rate=counts.sum(axis=0)/counts.sum()
        prior=(parent+10*global_rate)/(parent.sum(axis=1)[:,None]+10)
        return (counts+alpha*np.repeat(prior,30,axis=0))/(counts.sum(axis=1)[:,None]+alpha)
    losses={}
    for alpha in (5,20,80):
        losses[alpha]=float(np.mean(np.concatenate([
            -np.log(estimate(a.loc[a.season<year],alpha)[a.loc[a.season==year].cell,
                a.loc[a.season==year].action].clip(1e-9)) for year in (2023,2024,2025)])))
    b["fine_fourth"]=estimate(a,min(losses,key=losses.get)).tolist()
    b["fine_policy_cv"]=losses
    # Separate first downs and clock-killing from trailing/tied hurry-up.
    event=np.select([live.play_type.eq("punt"),live.play_type.eq("field_goal"),live.touchdown.eq(1),
        live.play_type.eq("qb_kneel"),live.play_type.eq("qb_spike"),live.sack.eq(1),live.out_of_bounds.eq(1),
        live.play_type.eq("pass")&live.complete_pass.ne(1)&live.qb_scramble.ne(1),
        live.first_down.eq(1)],["punt","fg","td","kneel","spike","sack","out","incomplete","first_down"],default="inbounds")
    live["event"]=event
    live["late"]=(half<=120)|(live.qtr.eq(4)&(half<=300))
    live["hurry"]=(half<=120)&live.score_differential.le(0)
    # Include no-play penalty transitions so their clock is not charged twice.
    timed=p.loc[p.play_type.isin(["run","pass","qb_kneel","qb_spike","punt","field_goal","no_play"])&
                p.two_point_attempt.ne(1)]
    elapsed=timed.game_seconds_remaining-timed.groupby("game_id").game_seconds_remaining.shift(-1)
    live["elapsed"]=elapsed.reindex(live.index)
    remaining=live.posteam_timeouts_remaining+live.defteam_timeouts_remaining
    live["timeout"]=remaining>remaining.groupby(live.game_id).shift(-1)
    clean=live.loc[live.elapsed.between(0,60)&live.qtr.eq(live.groupby("game_id").qtr.shift(-1))]
    clocks={}
    for (event,late,hurry,timeout),g in clean.groupby(["event","late","hurry","timeout"]):
        key=f"{clock_key(event,late)}_{int(hurry)}_{int(timeout)}"
        count=np.bincount(g.elapsed.round().astype(int),minlength=61)
        clocks[key]=dict(low=0,cdf=(count.cumsum()/count.sum()).tolist(),n=len(g),mean=float(g.elapsed.mean()))
    b["situational_clock"]=clocks;b["frozen_round"]="Final bounded mechanics round; no further tuning"
    path.write_text(json.dumps(b))
    clean.groupby(["event","late","hurry"]).elapsed.agg(["count","mean"]).to_csv(FLOW_OUT/"final_actual_clock.csv")
    third=live.loc[live.down.eq(3)&live.play_type.isin(["run","pass","qb_kneel","qb_spike"])].copy()
    third["bucket"]=np.digitize(third.ydstogo,[2,5,10])
    third["converted"]=third.first_down.eq(1)|third.touchdown.eq(1)
    third.groupby("bucket").converted.agg(["count","mean"]).to_csv(FLOW_OUT/"final_actual_third.csv")
    drives=[]
    for _,g in live.groupby(["game_id","posteam","drive"]):
        scr=g.play_type.isin(["run","pass","qb_kneel","qb_spike"])
        end=g.iloc[-1]
        outcome=("TD" if g.touchdown.eq(1).any() else "FG" if g.play_type.eq("field_goal").any() else
                 "punt" if g.play_type.eq("punt").any() else "turnover" if (g.interception.eq(1)|g.fumble_lost.eq(1)).any()
                 else "downs" if end.down==4 and not end.first_down==1 else "end_half")
        drives.append(dict(plays=int(scr.sum()),yards=float(g.loc[scr].yards_gained.sum()),
            start_own=100-g.iloc[0].yardline_100,three_and_out=int(scr.sum()==3 and outcome=="punt"),outcome=outcome))
    pd.DataFrame(drives).to_csv(FLOW_OUT/"final_actual_drives.csv",index=False)
    kicks=live.loc[live.play_type.eq("field_goal")]
    (kicks.kick_distance-kicks.yardline_100).value_counts().rename_axis("distance_minus_los").to_csv(FLOW_OUT/"kick_geometry.csv")


if __name__=="__main__":fit()
