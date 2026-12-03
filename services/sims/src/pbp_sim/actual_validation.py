"""Private actual-results evaluation. No publishing or official-model writes."""
import copy
import json
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.stats import norm
from src import config
from src.pbp_sim import training,strength,personnel,context_sources,context_policy,context_coverage
from src.pbp_sim.core import simulate
from src.features import build_features
from src.backtest_early import fair_snapshot_features
from src.game_model import fit_models,predict_games
from src.market_diagnostic import wilson_interval

OUT=config.PROJECT_ROOT/"generated-artifacts/pbp-actual-validation"


def past(frame,season,week):
    return frame.loc[(frame.season<season)|((frame.season==season)&(frame.week<week))]


def forecasts(game,ratings,qbs):
    rows=[]
    for side,other in (("home","away"),("away","home")):
        team,opp=game[side+"_team"],game[other+"_team"]
        own=ratings.loc[(game.season,game.week,team)]
        defense=ratings.loc[(game.season,game.week,opp)]
        row=dict(team=team,qb_id=game[side+"_starter_qb_id"],
            own_off_pass=own.off_pass,opp_def_pass=defense.def_pass,
            own_off_rush=own.off_rush,opp_def_rush=defense.def_rush,
            own_qb_delta=game[side+"_qb_delta"],own_qb_rating=game[side+"_starter_qb_rating"],
            own_success_rate=own.success_rate,opp_success_rate=defense.success_rate,
            own_neutral_pass_rate=own.neutral_pass_rate,own_plays_per_game=own.plays_per_game)
        values,_=context_sources.inputs(game.season,game.week,team,opp,row["qb_id"],
            dict(own_OL=np.nan,opp_EDGE=np.nan,opp_IDL=np.nan))
        row.update(values);rows.append(row)
    return pd.DataFrame(rows)


def scenarios(rows,history,game,seed):
    """Unknown is a state, not a numeric zero. Integrate four prior-only draws."""
    history=past(history,int(game.season),int(game.week))
    history=history.loc[history.season.ge(game.season-1)].copy()
    history["opponent"]=np.where(history.team.eq(history.home_team),history.away_team,history.home_team)
    rng=np.random.default_rng(seed)
    for k in range(4):
        frame=rows.copy()
        for i,row in frame.iterrows():
            opponent=game.away_team if row.team==game.home_team else game.home_team
            own=history.loc[history.team.eq(row.team)]
            defense=history.loc[history.opponent.eq(opponent)]
            if own.empty or defense.empty:raise ValueError("No past-only availability scenarios")
            a=own.iloc[rng.integers(len(own))];b=defense.iloc[rng.integers(len(defense))]
            frame.loc[i,["missing_OL","missing_EDGE","missing_IDL"]]=[a.missing_OL,b.missing_EDGE,b.missing_IDL]
            frame.loc[i,"availability_own_game"]=a.get("game_id")
            frame.loc[i,"availability_def_game"]=b.get("game_id")
        yield frame


def decorate(pack,model,rows,profiles,season,week,home,away):
    use=strength.attach(pack,model,rows)
    policies=context_policy.policies(season,week)
    for team,opp in ((home,away),(away,home)):
        use["teams"][team]["personnel"]=copy.deepcopy(profiles.get(team,{}))
        use["teams"][team]["policy_context"]=policies[team]
        context_coverage.apply(use,team,opp,season,week)
    return use


def metrics(frame, output_dir=OUT):
    results=[];cal=[]
    for cohort,g in frame.groupby("cohort"):
        for name in ("engine","team","close","blend"):
            margin=g[name+"_margin"];total=g[name+"_total"]
            row=dict(cohort=cohort,model=name,games=len(g),
                margin_mae=float((margin-g.actual_margin).abs().mean()),
                total_mae=float((total-g.actual_total).abs().mean()),
                points_mae=float(pd.concat([((total+margin)/2-g.home_score).abs(),
                                           ((total-margin)/2-g.away_score).abs()]).mean()))
            for kind,forecast,market,actual in (("ATS",margin,g.close_margin,g.actual_margin),
                                               ("OU",total,g.close_total,g.actual_total)):
                edge=forecast-market;outcome=actual-market
                eligible=edge.notna()&outcome.notna()&edge.ne(0)
                wins=int(((edge*outcome>0)&eligible).sum());losses=int(((edge*outcome<0)&eligible).sum())
                pushes=int((outcome.eq(0)&eligible).sum())
                low,high=wilson_interval(wins,losses) if wins+losses else (np.nan,np.nan)
                row.update({kind+"_wins":wins,kind+"_losses":losses,kind+"_pushes":pushes,
                            kind+"_wilson_low":low,kind+"_wilson_high":high})
            if name+"_prob" in g:
                prob=g[name+"_prob"];valid=prob.notna()&g.actual_margin.ne(0)
                row["prob_games"]=int(valid.sum())
                row["brier"]=float(((prob[valid]-g.loc[valid,"actual_margin"].gt(0))**2).mean())
                for bucket in range(10):
                    mask=valid&np.floor(prob.clip(upper=.999999)*10).eq(bucket)
                    if mask.any():cal.append(dict(cohort=cohort,model=name,bin=bucket,
                        n=int(mask.sum()),predicted=prob[mask].mean(),observed=g.loc[mask,"actual_margin"].gt(0).mean()))
            results.append(row)
    output_dir.mkdir(parents=True,exist_ok=True)
    pd.DataFrame(results).to_csv(output_dir/"scores.csv",index=False)
    pd.DataFrame(cal).to_csv(output_dir/"calibration.csv",index=False)


def adjust_benchmark():
    from src.publish_model import load_model
    from src.pbp_sim.availability_scenarios import expected
    frame=pd.read_csv(OUT/"holdout_games.csv")
    if "base_team_margin" not in frame:
        for key in ("margin","total","prob"):frame["base_team_"+key]=frame["team_"+key]
    d=strength.dataset();effects=load_model()["effects"]
    frame["home_team"]=frame.game_id.str.split("_").str[-1]
    frame["away_team"]=frame.game_id.str.split("_").str[-2]
    for _,g in frame.groupby("season"):
        scales=g.base_team_margin/norm.ppf(g.base_team_prob)
        sigma=float(scales.replace([np.inf,-np.inf],np.nan).median())
        for index,game in g.iterrows():
            _,delta,_=expected(game,d,effects)
            for key in ("margin","total"):
                frame.loc[index,"team_"+key]=game["base_team_"+key]+delta[key]
                frame.loc[index,"blend_"+key]=(game["engine_"+key]+frame.loc[index,"team_"+key])/2
            frame.loc[index,"team_prob"]=norm.cdf(frame.loc[index,"team_margin"]/sigma)
    probabilities=OUT/"team_probabilities.csv"
    frame["team_probability_method"]="prior-training residual Gaussian"
    if probabilities.exists():
        p=pd.read_csv(probabilities).drop_duplicates("game_id").set_index("game_id").team_prob
        mask=frame.game_id.isin(p.index)
        frame.loc[mask,"team_prob"]=frame.loc[mask,"game_id"].map(p)
        frame.loc[mask,"team_probability_method"]="original paired-residual simulation"
    frame.to_csv(OUT/"holdout_games.csv",index=False)
    metrics(frame)


def run():
    OUT.mkdir(parents=True,exist_ok=True)
    d=strength.dataset();ph=personnel.history()
    schedules=pd.concat([pd.read_parquet(config.RAW_DIR/f"schedules_{y}.parquet") for y in range(2018,2027)]).drop_duplicates("game_id")
    ratings=pd.read_parquet(config.PROCESSED_DIR/"ratings_cache.parquet")
    qbs=pd.read_parquet(config.PROCESSED_DIR/"qb_ratings_cache.parquet")
    features=fair_snapshot_features(build_features(schedules,ratings,qbs,qb_mode="pre_week"))
    ratings=ratings.set_index(["season","as_of_week","team"])
    results=[];team_draws=[];errors=[]
    for season,weeks in ((2025,range(9,19)),(2026,range(1,9))):
        game_model=fit_models(features,season,include_qb=True)
        target=features.loc[features.season.eq(season)&features.week.isin(weeks)&features.completed].copy()
        refs=predict_games(game_model,target)
        train=features.loc[features.season.lt(season)&features.eligible]
        # Original margin model, evaluated on its training rows only for a
        # probability residual scale; this is not a new point calibration.
        from src.features import MODEL_FEATURES,QB_NUMERIC_FEATURES
        residual=train.actual_margin-game_model.margin.predict(train[list(MODEL_FEATURES+QB_NUMERIC_FEATURES)])
        sigma=float(residual.std())
        for week,games in refs.groupby("week"):
            model,_=strength.fit(d,season,int(week));pp,_=personnel.profiles(ph,season,int(week))
            file=training.DIRECTORY/f"kernels_{season}_before_week_{int(week):02d}.json"
            pack=json.loads(file.read_text()) if file.exists() else training.fit(season,int(week))
            pack=strength.calibrate_units(pack)
            for _,game in games.iterrows():
                try:
                    rows=forecasts(game,ratings,qbs);draws=[]
                    for k,inputs in enumerate(scenarios(rows,d,game,1102)):
                        use=decorate(pack,model,inputs,pp,season,int(week),game.home_team,game.away_team)
                        draws.append(simulate(use,game.home_team,game.away_team,sims=250,seed=1102+k)["draws"])
                    draw=pd.concat(draws,ignore_index=True)
                    margin=draw.home_points-draw.away_points;total=draw.home_points+draw.away_points
                    record=dict(game_id=game.game_id,season=season,week=week,cohort=f"{season} holdout",
                        home_score=game.home_score,away_score=game.away_score,actual_margin=game.actual_margin,
                        actual_total=game.actual_total,engine_margin=margin.mean(),engine_total=total.mean(),
                        engine_prob=(margin.gt(0).sum()+.5*margin.eq(0).sum())/len(margin),
                        team_margin=game.projected_margin,team_total=game.projected_total,
                        team_prob=norm.cdf(game.projected_margin/sigma),
                        close_margin=game.spread_line,close_total=game.total_line,
                        availability_status="Unknown: four past-only scenarios; 250 draws each")
                    def implied(odds):
                        return -odds/(100-odds) if odds<0 else 100/(100+odds)
                    h,a=implied(game.home_moneyline),implied(game.away_moneyline)
                    record["close_prob"]=h/(h+a)
                    for key in ("margin","total"):record["blend_"+key]=(record["engine_"+key]+record["team_"+key])/2
                    results.append(record)
                    for side,team in (("home",game.home_team),("away",game.away_team)):
                        team_draws.append(dict(game_id=game.game_id,season=season,week=week,team=team,
                            **{c.removeprefix(side+"_"):draw[c].mean() for c in draw if c.startswith(side+"_")},
                            **{f"margin_{n}":float(margin.abs().eq(n).mean()) for n in (3,7,10)}))
                except Exception as exc:
                    errors.append(dict(game_id=game.game_id,error=str(exc)))
            pd.DataFrame(results).to_csv(OUT/"holdout_games.csv",index=False)
            pd.DataFrame(team_draws).to_csv(OUT/"team_means.csv",index=False)
            pd.DataFrame(errors,columns=["game_id","error"]).to_csv(OUT/"gaps.csv",index=False)
            print(season,week,len(results),"completed;",len(errors),"gaps",flush=True)
    metrics(pd.DataFrame(results))


if __name__=="__main__":run()
