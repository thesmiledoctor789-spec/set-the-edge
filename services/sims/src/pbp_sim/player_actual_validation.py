"""Paired pregame-cohort player diagnostics; failed anchors stay labeled."""
import json
import copy
import time
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import pandas as pd
from src import config
from src.pbp_sim import strength,personnel,training
from src.pbp_sim.actual_validation import OUT,forecasts,scenarios,decorate
from src.pbp_sim.core import simulate
from src.pbp_sim.anchoring import anchor
from src.features import build_features
from src.backtest_early import fair_snapshot_features
from src.game_model import fit_models,predict_games
from src.team_stats import team_rows,fit_stat_heads,STATS
from src.simulation import residual_pool,simulate_game
from src.player_usage import build_history
from src.player_efficiency import PlayerEfficiency
from src.player_project import project_team
from src.prediction_log import kickoff_time
from src.publish_model import load_model
from src.pbp_sim.availability_scenarios import expected,PriorLayer


def run(resume=False):
    OUT.mkdir(parents=True,exist_ok=True)
    d=strength.dataset();ph=personnel.history()
    old=pd.read_parquet(config.PROCESSED_DIR/"team_stat_oof_predictions.parquet")
    pairs=pd.read_parquet(config.PROCESSED_DIR/"team_game_paired_residuals.parquet")
    schedules=pd.concat([pd.read_parquet(config.RAW_DIR/f"schedules_{y}.parquet") for y in range(2018,2027)]).drop_duplicates("game_id")
    ratings=pd.read_parquet(config.PROCESSED_DIR/"ratings_cache.parquet")
    qbs=pd.read_parquet(config.PROCESSED_DIR/"qb_ratings_cache.parquet")
    features=fair_snapshot_features(build_features(schedules,ratings,qbs,qb_mode="pre_week"))
    ratings=ratings.set_index(["season","as_of_week","team"])
    data=build_history(2026);bundle=load_model();effects=bundle["effects"]
    efficiency=copy.copy(bundle["efficiency"])
    efficiency.cb_effects=copy.copy(efficiency.cb_effects)
    records=[];gaps=[];anchors=[];probabilities=[]
    completed=set()
    if resume and (OUT/"player_games.csv").exists():
        records=pd.read_csv(OUT/"player_games.csv").to_dict("records")
        gaps=pd.read_csv(OUT/"player_gaps.csv").to_dict("records")
        probabilities=pd.read_csv(OUT/"team_probabilities.csv").to_dict("records")
        saved=pd.read_csv(OUT/"holdout_anchors.csv")
        anchors=[saved]
        completed={x["game_id"] for x in probabilities}-{x["game_id"] for x in gaps}
    pool_workers=ProcessPoolExecutor(max_workers=4,mp_context=multiprocessing.get_context("spawn"))
    for year,weeks in ((2025,range(9,19)),(2026,range(1,9))):
        gm=fit_models(features,year,include_qb=True)
        games=predict_games(gm,features.loc[features.season.eq(year)&features.week.isin(weeks)&features.completed])
        games["projection_method"]="strict_pre_week"
        targets=fit_stat_heads(old.loc[old.season.lt(year)],team_rows(games,old))
        _,pool=residual_pool(pairs,year)
        for week,weekly in games.groupby("week"):
            model,_=strength.fit(d,year,int(week));pp,_=personnel.profiles(ph,year,int(week))
            file=training.DIRECTORY/f"kernels_{year}_before_week_{int(week):02d}.json"
            base=strength.calibrate_units(json.loads(file.read_text()) if file.exists() else training.fit(year,int(week)))
            for _,game in weekly.iterrows():
                if game.game_id in completed:continue
                try:
                    rows=forecasts(game,ratings,qbs)
                    packs=[decorate(base,model,x,pp,year,int(week),game.home_team,game.away_team)
                           for x in scenarios(rows,d,game,1102)]
                    def mixture(pack,home,away,*,sims,seed,efficiency_multipliers=None,collect=False):
                        start=time.perf_counter()
                        jobs=[pool_workers.submit(simulate,p,home,away,sims=sims//4,seed=seed+k,
                            efficiency_multipliers=efficiency_multipliers,collect_players=collect) for k,p in enumerate(packs)]
                        parts=[job.result() for job in jobs]
                        arrays={key:np.concatenate([p["player_arrays"][key] for p in parts]) for key in parts[0]["player_arrays"]}
                        return dict(draws=pd.concat([p["draws"] for p in parts],ignore_index=True),
                            seconds=time.perf_counter()-start,player_arrays=arrays)
                    predicted=targets.loc[targets.game_id.eq(game.game_id)]
                    predicted=predicted.copy()
                    af,changes,units=expected(game,d,effects)
                    for side,team in (("home",game.home_team),("away",game.away_team)):
                        mask=predicted.team.eq(team)
                        for stat in STATS:
                            predicted.loc[mask,"predicted_"+stat]+=effects.model(year,stat).predict(af.loc[[team]])[0]
                        margin=game.projected_margin+changes["margin"];total=game.projected_total+changes["total"]
                        predicted.loc[mask,"projected_points"]=max(0.,(total+(margin if side=="home" else -margin))/2)
                    if efficiency.cb_effects is not None:
                        efficiency.cb_effects.layer=PriorLayer(bundle["effects"].layer,year,int(week),units)
                    goals=[[float(predicted.loc[predicted.side.eq(side),"predicted_"+m].iloc[0])
                            if m!="points" else float(predicted.loc[predicted.side.eq(side),"projected_points"].iloc[0])
                            for m in ("passing_yards","rushing_yards","points")] for side in ("home","away")]
                    anchored=anchor(packs[0],game.home_team,game.away_team,goals,sims=1000,simulator=mixture)
                    candidate=mixture(packs[0],game.home_team,game.away_team,sims=1000,seed=1102,
                                      efficiency_multipliers=anchored["multipliers"],collect=True)
                    a=anchored["gaps"];a.insert(0,"game_id",game.game_id);anchors.append(a)
                    original=simulate_game(game.to_dict(),predicted,pool,draws=1000)
                    margin=original.home_points-original.away_points
                    probabilities.append(dict(game_id=game.game_id,team_prob=float(
                        (margin.gt(0).sum()+.5*margin.eq(0).sum())/len(margin))))
                    for side,opp in (("home","away"),("away","home")):
                        team=game[side+"_team"]
                        raw=original[[c for c in original if c.startswith(side+"_")]].rename(columns=lambda c:c.removeprefix(side+"_"))
                        projected,_,_=project_team(data,efficiency,raw,season=year,week=int(week),team=team,
                            opponent=game[opp+"_team"],qb_name=game[side+"_starter_qb_name"],
                            cutoff=kickoff_time(game),historical=True,phase8=True)
                        actual=data.history.loc[data.history.season.eq(year)&data.history.week.eq(week)&data.history.team.eq(team)].set_index("player_id")
                        if actual.empty:raise ValueError("Actual player data missing; cannot grade missing observations as zero")
                        for player in projected.loc[projected.meaningful_pre_game].itertuples():
                            for stat,label in (("passing_yards","pass_yards"),("rushing_yards","rush_yards"),
                                               ("receiving_yards","receiving_yards"),("receptions","receptions")):
                                allowed=(("passing_yards","rushing_yards") if str(player.role).startswith("QB") else
                                    ("rushing_yards","receiving_yards","receptions") if str(player.role).startswith("RB") else
                                    ("receiving_yards","receptions"))
                                if stat not in allowed:continue
                                values=[v for (tm,pid,role,st),v in candidate["player_arrays"].items()
                                        if tm==team and pid==player.player_id and st==stat]
                                v=sum(values) if values else np.array([np.nan])
                                truth=float(actual.loc[player.player_id,stat]) if player.player_id in actual.index else 0.
                                records.append(dict(game_id=game.game_id,season=year,week=week,team=team,
                                    player_id=player.player_id,role=player.role,stat=stat,actual=truth,
                                    engine_median=float(np.median(v)),engine_p10=float(np.quantile(v,.1)),
                                    engine_p90=float(np.quantile(v,.9)),baseline_median=getattr(player,label+"_median"),
                                    baseline_p10=getattr(player,label+"_p10"),baseline_p90=getattr(player,label+"_p90"),
                                    converged=bool(a.loc[a.team.eq(team),"converged"].all())))
                except Exception as exc:gaps.append(dict(game_id=game.game_id,error=str(exc)))
                print(game.game_id,len(records),"player rows;",len(gaps),"gaps",flush=True)
                pd.DataFrame(records).to_csv(OUT/"player_games.csv",index=False)
                pd.DataFrame(gaps,columns=["game_id","error"]).to_csv(OUT/"player_gaps.csv",index=False)
                pd.DataFrame(probabilities).to_csv(OUT/"team_probabilities.csv",index=False)
                if anchors:pd.concat(anchors).to_csv(OUT/"holdout_anchors.csv",index=False)
            pd.DataFrame(records).to_csv(OUT/"player_games.csv",index=False)
            pd.DataFrame(gaps,columns=["game_id","error"]).to_csv(OUT/"player_gaps.csv",index=False)
            pd.DataFrame(probabilities).to_csv(OUT/"team_probabilities.csv",index=False)
            if anchors:pd.concat(anchors).to_csv(OUT/"holdout_anchors.csv",index=False)
            print(year,week,len(records),"player rows",len(gaps),"gaps",flush=True)
    pool_workers.shutdown()
    frame=pd.DataFrame(records);report=[]
    for (year,role,stat),g in frame.groupby(["season","role","stat"]):
        paired=g.loc[g.engine_median.notna()&g.baseline_median.notna()]
        for name in ("engine","baseline"):
            report.append(dict(season=year,role=role,stat=stat,model=name,n=len(paired),
                selected=len(g),forecast_coverage=len(paired)/len(g),
                mae=(paired[name+"_median"]-paired.actual).abs().mean(),
                coverage=(paired.actual.ge(paired[name+"_p10"])&paired.actual.le(paired[name+"_p90"])).mean(),
                converged_fraction=g.converged.mean()))
    pd.DataFrame(report).to_csv(OUT/"player_metrics.csv",index=False)


if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument("--resume",action="store_true")
    run(resume=parser.parse_args().resume)
