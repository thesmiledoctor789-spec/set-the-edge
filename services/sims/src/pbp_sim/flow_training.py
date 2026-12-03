"""Private typical-game policy/clock fitting; no score targets or official models."""
import json
from functools import lru_cache
import numpy as np
import pandas as pd
from src.engine_coverage import narrow_pbp
from src.pbp_sim.actual_validation import OUT

FLOW_OUT=OUT.parent/"pbp-flow-realism"


def fourth_cell(distance,field,margin,seconds):
    return (np.digitize(distance,[1.5,3.5,6.5,10.5])*180+
            np.digitize(field,[10,20,35,50,70])*30+
            np.digitize(margin,[-8,-3,0,3,8])*5+
            np.digitize(seconds,[30,120,300,900]))


def fourth_table(frame,alpha=20):
    parent=frame.groupby("parent").action.value_counts().unstack(fill_value=0).reindex(columns=[0,1,2],fill_value=0)
    global_rate=frame.action.value_counts(normalize=True).reindex([0,1,2],fill_value=0).to_numpy()
    prior=(parent+global_rate*10).div(parent.sum(axis=1)+10,axis=0)
    counts=frame.groupby("cell").action.value_counts().unstack(fill_value=0).reindex(index=range(900),columns=[0,1,2],fill_value=0)
    priors=prior.reindex(np.arange(900)//30).fillna(pd.Series(global_rate,index=[0,1,2])).to_numpy()
    return (counts.to_numpy()+alpha*priors)/(counts.sum(axis=1).to_numpy()[:,None]+alpha)


def clock_key(event,late):
    return str(event)+("_late" if late else "_normal")


def gain_cell(down,distance,field):
    return (np.asarray(down).astype(int).clip(1,4)-1)*16+np.digitize(distance,[2,5,10])*4+np.digitize(field,[10,20,50])


def fit():
    FLOW_OUT.mkdir(parents=True,exist_ok=True)
    columns="""game_id play_id season week season_type posteam play_type no_play
    two_point_attempt down ydstogo yardline_100 score_differential game_seconds_remaining
    qtr qb_kneel qb_spike qb_scramble qb_dropback sack complete_pass out_of_bounds touchdown yards_gained interception
    field_goal_result kick_distance touchback extra_point_result two_point_conv_result
    posteam_timeouts_remaining defteam_timeouts_remaining drive pass_touchdown rush_touchdown
    penalty penalty_team penalty_yards defteam first_down_penalty""".split()
    p=pd.concat([narrow_pbp(y,columns) for y in range(2019,2026)],ignore_index=True)
    p=p.loc[p.season_type.eq("REG")].sort_values(["game_id","play_id"])
    valid=p.play_type.ne("no_play")&p.two_point_attempt.ne(1)
    actions=p.loc[valid&p.down.eq(4)&p.play_type.isin(["run","pass","punt","field_goal"])&
                  p.yardline_100.notna()&p.ydstogo.notna()].copy()
    actions["action"]=np.select([actions.play_type.eq("field_goal"),actions.play_type.eq("punt")],[1,2],default=0)
    actions["cell"]=fourth_cell(actions.ydstogo,actions.yardline_100,
                              actions.score_differential.fillna(0),actions.game_seconds_remaining)
    actions["parent"]=actions.cell//30
    # Select backoff strength only by decision log loss on chronological folds.
    losses={}
    for alpha in (5,20,80,200):
        values=[]
        for year in (2023,2024,2025):
            train=actions.loc[actions.season.lt(year)];test=actions.loc[actions.season.eq(year)]
            probability=fourth_table(train,alpha)[test.cell.to_numpy(),test.action.to_numpy()]
            values.extend(-np.log(probability.clip(1e-8)))
        losses[alpha]=float(np.mean(values))
    alpha=min(losses,key=losses.get);policy=fourth_table(actions,alpha)
    expected=policy[actions.cell.to_numpy()]
    tendency={}
    # Residual multinomial tendency, strongly shrunk for small team samples.
    for team,idx in actions.groupby("posteam").indices.items():
        observed=np.bincount(actions.iloc[idx].action,minlength=3)
        exp=expected[idx].sum(axis=0)
        tendency[team]=((observed+100*exp/len(idx))/(exp+100*exp/len(idx))).tolist()
    live=p.loc[valid&p.play_type.isin(["pass","run","punt","field_goal","qb_kneel","qb_spike"])].copy()
    penalties=p.loc[p.play_type.eq("no_play")&p.penalty.eq(1)&p.penalty_yards.gt(0)&
                    (p.penalty_team.eq(p.posteam)|p.penalty_team.eq(p.defteam))].copy()
    events=pd.concat([live,penalties]).sort_values(["game_id","play_id"])
    elapsed=events.game_seconds_remaining-events.groupby("game_id").game_seconds_remaining.shift(-1)
    live["elapsed"]=elapsed.reindex(live.index)
    penalties["elapsed"]=elapsed.reindex(penalties.index)
    event=np.select([live.play_type.eq("punt"),live.play_type.eq("field_goal"),live.touchdown.eq(1),
        live.qb_kneel.eq(1),live.qb_spike.eq(1),live.sack.eq(1),live.out_of_bounds.eq(1),
        live.play_type.eq("pass")&live.complete_pass.ne(1)&live.qb_scramble.ne(1)],
        ["punt","fg","td","kneel","spike","sack","out","incomplete"],default="inbounds")
    live["event"]=event
    half=np.where(live.game_seconds_remaining>1800,live.game_seconds_remaining-1800,live.game_seconds_remaining)
    live["late"]=(half<=120)|(live.qtr.eq(4)&(half<=300))
    remaining=live.posteam_timeouts_remaining+live.defteam_timeouts_remaining
    live["timeout_used"]=remaining>remaining.groupby(live.game_id).shift(-1)
    clock={}
    next_quarter=live.groupby("game_id").qtr.shift(-1)
    clean=live.loc[live.elapsed.between(0,60)&live.qtr.eq(next_quarter)]
    for (event,late,timeout_used),g in clean.groupby(["event","late","timeout_used"]):
        counts=np.bincount(g.elapsed.round().astype(int),minlength=61)
        clock[clock_key(event,late)+("_timeout" if timeout_used else "")]=dict(low=0,cdf=(counts.cumsum()/counts.sum()).tolist(),n=len(g),mean=float(g.elapsed.mean()))
    penalty_clock=penalties.loc[penalties.elapsed.between(0,60),"elapsed"].round().astype(int)
    count=np.bincount(penalty_clock,minlength=61)
    penalty_cdf=dict(low=0,cdf=(count.cumsum()/count.sum()).tolist())
    penalties["offensive"]=penalties.penalty_team.eq(penalties.posteam)
    penalties["automatic_first"]=penalties.first_down_penalty.eq(1)
    outcomes=penalties.groupby(["offensive","automatic_first","penalty_yards"]).size().reset_index(name="n")
    penalty_model=dict(rate=len(penalties)/(len(penalties)+len(live)),
        offensive=outcomes.offensive.tolist(),automatic_first=outcomes.automatic_first.tolist(),
        yards=outcomes.penalty_yards.tolist(),cdf=(outcomes.n.cumsum()/outcomes.n.sum()).tolist(),clock=penalty_cdf)
    scr=live.loc[live.down.notna()&live.ydstogo.notna()&live.yardline_100.notna()&
                 live.qb_kneel.ne(1)&live.qb_spike.ne(1)].copy()
    scr["gain_cell"]=gain_cell(scr.down,scr.ydstogo,scr.yardline_100)
    gain_tables={}
    for name,mask in (("pass",scr.complete_pass.eq(1)),("rush",scr.play_type.eq("run")&scr.qb_scramble.ne(1)),
                      ("scramble",scr.qb_scramble.eq(1))):
        data=scr.loc[mask&scr.yards_gained.notna()]
        counts=np.zeros((64,120))
        np.add.at(counts,(data.gain_cell.to_numpy(),data.yards_gained.round().astype(int).clip(-20,99)+20),1)
        # Context backoff remains within the same field-position bucket.
        parent=np.array([counts[np.arange(64)%4==i].sum(axis=0) for i in range(4)])
        prior=parent/parent.sum(axis=1)[:,None]
        probabilities=(counts+20*prior[np.arange(64)%4])/(counts.sum(axis=1)[:,None]+20)
        gain_tables[name]=probabilities.cumsum(axis=1).tolist()
    db=scr.loc[scr.qb_dropback.eq(1)]
    event_ratios={}
    for name in ("complete_pass","sack","qb_scramble","interception"):
        observed=db.groupby("gain_cell")[name].agg(["sum","count"]).reindex(range(64),fill_value=0)
        base=float(db[name].mean())
        event_ratios[name]=((observed["sum"]+100*base)/(observed["count"]+100)/base).tolist()
    # Observed first offensive field position after each kickoff, not a fixed 35.
    start=p.yardline_100.where(valid&p.play_type.isin(["pass","run","qb_kneel","qb_spike"]))
    next_field=start.groupby(p.game_id).bfill()
    kickoffs=p.loc[p.play_type.eq("kickoff")].copy()
    kickoffs["start"]=next_field.loc[kickoffs.index]
    kicks={}
    for era,subset in (("2019_2023",kickoffs.loc[kickoffs.season.le(2023)]),
                       ("2024",kickoffs.loc[kickoffs.season.eq(2024)]),
                       ("2025",kickoffs.loc[kickoffs.season.eq(2025)])):
        g=subset.loc[subset.start.between(1,99)]
        counts=np.bincount(g.start.round().astype(int),minlength=100)
        kicks[era]=dict(low=0,cdf=(counts.cumsum()/counts.sum()).tolist(),touchback_rate=float(g.touchback.mean()),n=len(g))
        for name,mask in (("touchback",g.touchback.eq(1)),("return",g.touchback.ne(1))):
            observed=g.loc[mask,"start"].round().astype(int)
            counts=np.bincount(observed,minlength=100)
            kicks[era][name]=dict(low=0,cdf=(counts.cumsum()/counts.sum()).tolist())
    conversions=p.loc[p.extra_point_result.notna()|p.two_point_attempt.eq(1)].copy()
    conversions["score_bin"]=conversions.score_differential.fillna(0).round().astype(int).clip(-40,40)+40
    conversions["time_bin"]=np.digitize(conversions.game_seconds_remaining,[30,120,300,900])
    pat=np.zeros((81,5));two=np.zeros((81,5))
    np.add.at(pat,(conversions.score_bin,conversions.time_bin),1)
    np.add.at(two,(conversions.score_bin,conversions.time_bin),conversions.two_point_attempt.fillna(0))
    score_prior=(two.sum(axis=1)+.1)/(pat.sum(axis=1)+1)
    two_policy=(two+5*score_prior[:,None])/(pat+5)
    rz=[]
    for threshold in (10,20):
        for year in (2023,2024,2025):
            plays=p.loc[p.season.eq(year)&valid&p.two_point_attempt.ne(1)&
                        p.play_type.isin(["pass","run","punt","field_goal","qb_kneel","qb_spike"])]
            for _,g in plays.groupby(["game_id","posteam","drive"]):
                if not (g.yardline_100<=threshold).any():continue
                rz.append(dict(season=year,inside=threshold,td=int(g.pass_touchdown.eq(1).any()|g.rush_touchdown.eq(1).any()),
                               fg_attempts=int(g.play_type.eq("field_goal").any()),fg_makes=int(g.field_goal_result.eq("made").any())))
    pd.DataFrame(rz).groupby(["season","inside"]).agg(entries=("td","size"),td=("td","sum"),
        fg_attempts=("fg_attempts","sum"),fg_makes=("fg_makes","sum")).to_csv(FLOW_OUT/"actual_redzone.csv")
    bundle=dict(fourth_policy=policy.tolist(),fourth_alpha=alpha,decision_cv_logloss=losses,
                tendency=tendency,clock=clock,kickoffs=kicks,gain_tables=gain_tables,event_ratios=event_ratios,penalties=penalty_model,
                two_point_policy=two_policy.tolist(),
                two_point_success=float(conversions.loc[conversions.two_point_attempt.eq(1)].two_point_conv_result.eq("success").mean()),
                out_rate=float(live.loc[(live.play_type.eq("run")|live.complete_pass.eq(1)|live.qb_scramble.eq(1))&live.touchdown.ne(1)].out_of_bounds.mean()),
                xp_rate=float(p.extra_point_result.eq("good").sum()/p.extra_point_result.notna().sum()),
                training="2019–2025; decisions and event timing only; no score targets")
    path=FLOW_OUT/"flow_parameters.json"
    if path.exists():
        previous=json.loads(path.read_text())
        if "player_dispersion" in previous:bundle["player_dispersion"]=previous["player_dispersion"]
    path.write_text(json.dumps(bundle))
    actions.groupby(["season","week","parent","action"]).size().rename("n").reset_index().to_csv(FLOW_OUT/"actual_fourth_counts.csv",index=False)
    clean.groupby(["event","late"]).elapsed.agg(["count","mean","median"]).to_csv(FLOW_OUT/"actual_clock.csv")
    print(json.dumps({k:bundle[k] for k in ("fourth_alpha","decision_cv_logloss","xp_rate")}),flush=True)
    return bundle


@lru_cache(maxsize=1)
def load():
    return json.loads((FLOW_OUT/"flow_parameters.json").read_text())


if __name__=="__main__":fit()
