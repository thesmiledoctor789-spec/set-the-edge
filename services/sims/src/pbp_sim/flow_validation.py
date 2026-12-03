"""Paired raw old/flow engine evaluation; no anchoring or target matching."""
import copy
import json
import hashlib
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import pandas as pd
from src import config
from src.pbp_sim import actual_validation as av,training,strength,personnel
from src.pbp_sim.core import simulate
from src.pbp_sim.flow_training import FLOW_OUT,load


def run(year):
    dest=FLOW_OUT/str(year);dest.mkdir(parents=True,exist_ok=True)
    parameters=load()
    digest=hashlib.sha256(json.dumps(parameters,sort_keys=True).encode()).hexdigest()
    d=strength.dataset();ph=personnel.history()
    schedules=pd.concat([pd.read_parquet(config.RAW_DIR/f"schedules_{y}.parquet") for y in range(2018,2027)]).drop_duplicates("game_id")
    ratings=pd.read_parquet(config.PROCESSED_DIR/"ratings_cache.parquet")
    qbs=pd.read_parquet(config.PROCESSED_DIR/"qb_ratings_cache.parquet")
    features=av.fair_snapshot_features(av.build_features(schedules,ratings,qbs,qb_mode="pre_week"))
    model=av.fit_models(features,year,include_qb=True)
    weeks=range(9,19) if year==2025 else range(1,9)
    refs=av.predict_games(model,features.loc[features.season.eq(year)&features.week.isin(weeks)&features.completed])
    ratings=ratings.set_index(["season","as_of_week","team"])
    cohort=pd.read_csv(av.OUT/"player_games.csv")
    records=[];teams=[];players=[];audit=[];gaps=[]
    with ProcessPoolExecutor(max_workers=4,mp_context=multiprocessing.get_context("spawn")) as pool:
        for week,games in refs.groupby("week"):
            model,_=strength.fit(d,year,int(week));pp,_=personnel.profiles(ph,year,int(week))
            file=training.DIRECTORY/f"kernels_{year}_before_week_{int(week):02d}.json"
            pack=strength.calibrate_units(json.loads(file.read_text()))
            for _,game in games.iterrows():
                try:
                    rows=av.forecasts(game,ratings,qbs)
                    packs=[av.decorate(pack,model,inputs,pp,year,int(week),game.home_team,game.away_team)
                           for inputs in av.scenarios(rows,d,game,1102)]
                    for variant in ("before","after"):
                        jobs=[]
                        for k,base in enumerate(packs):
                            use=copy.deepcopy(base)
                            if variant=="after":use["flow_parameters"]=parameters
                            jobs.append(pool.submit(simulate,use,game.home_team,game.away_team,
                                                    sims=250,seed=1102+k,collect_players=True))
                        parts=[job.result() for job in jobs]
                        draws=pd.concat([part["draws"] for part in parts],ignore_index=True)
                        margin=draws.home_points-draws.away_points;total=draws.home_points+draws.away_points
                        records.append(dict(game_id=game.game_id,season=year,week=week,variant=variant,
                            margin=margin.mean(),total=total.mean(),home_points=draws.home_points.mean(),away_points=draws.away_points.mean(),
                            actual_margin=game.actual_margin,actual_total=game.actual_total,
                            actual_home=game.home_score,actual_away=game.away_score,
                            **{f"margin_{n}":margin.abs().eq(n).mean() for n in (1,3,4,6,7,8,10,14)},
                            **{f"total_{n}_{n+9}":((total>=n)&(total<n+10)).mean() for n in range(0,120,10)}))
                        for side,team in (("home",game.home_team),("away",game.away_team)):
                            teams.append(dict(game_id=game.game_id,variant=variant,team=team,
                                **{c.removeprefix(side+"_"):draws[c].mean() for c in draws if c.startswith(side+"_")}))
                        for part in parts:
                            audit.append(dict(game_id=game.game_id,variant=variant,audit=part["flow_audit"]))
                        for row in cohort.loc[cohort.game_id.eq(game.game_id)].itertuples():
                            chunks=[]
                            for part in parts:
                                values=[v for (tm,pid,role,stat),v in part["player_arrays"].items()
                                        if tm==row.team and pid==row.player_id and stat==row.stat]
                                chunks.append(sum(values) if values else np.full(250,np.nan))
                            values=np.concatenate(chunks)
                            players.append(dict(game_id=game.game_id,variant=variant,team=row.team,player_id=row.player_id,
                                role=row.role,stat=row.stat,actual=row.actual,median=np.median(values),
                                p10=np.quantile(values,.1),p90=np.quantile(values,.9)))
                        if game.game_id==refs.iloc[0].game_id:
                            parts[0]["play_log"].to_csv(dest/f"{variant}_play_preview.csv",index=False)
                    print(game.game_id,"complete",flush=True)
                except Exception as exc:
                    gaps.append(dict(game_id=game.game_id,error=str(exc)));print(game.game_id,"ERROR",str(exc),flush=True)
                for name,data in (("games",records),("teams",teams),("players",players)):
                    pd.DataFrame(data).to_csv(dest/f"{name}.csv",index=False)
                pd.DataFrame(gaps,columns=["game_id","error"]).to_csv(dest/"gaps.csv",index=False)
                (dest/"audit.json").write_text(json.dumps(audit))
    (dest/"metadata.json").write_text(json.dumps(dict(season=year,parameter_sha256=digest,
        expected_games=len(refs),completed_games=len(records)//2,
        scope="2025 development" if year==2025 else "2026 reused evaluation after prior inspection",sims=1000)))
    if gaps:raise RuntimeError(f"{len(gaps)} games failed; see gaps.csv")


if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser();p.add_argument("--year",type=int,choices=[2025,2026],required=True)
    run(p.parse_args().year)
