"""Paired v1/v2 replay of the retained historical evaluation; no tuning."""
import copy
import json
import multiprocessing
import pickle
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pandas as pd

from src import config
from src.pbp_sim import actual_validation as av, personnel, strength, training
from src.pbp_sim.core import simulate
from src.pbp_sim.phase11b import parameters
from src.qb_rushing_profile import attach_engine

OUT = Path("generated-artifacts/part-b/historical")


def sample(pack, home, away, seed):
    return simulate(pack, home, away, sims=250, seed=seed)["draws"]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    b = pickle.loads(Path("generated-artifacts/part-b/JAX_BAL/enriched_bundle.pickle").read_bytes())
    flow, release = parameters()
    d, ph = strength.dataset(), personnel.history()
    schedules = pd.concat([pd.read_parquet(config.RAW_DIR/f"schedules_{y}.parquet")
                           for y in range(2018,2027)]).drop_duplicates("game_id")
    ratings = pd.read_parquet(config.PROCESSED_DIR/"ratings_cache.parquet")
    qbs = pd.read_parquet(config.PROCESSED_DIR/"qb_ratings_cache.parquet")
    # Preserve the original audit's pre-week starter identity/features. A
    # schedule's actual-starting-QB columns are not forecast inputs.
    features = av.fair_snapshot_features(av.build_features(schedules,ratings,qbs,qb_mode="pre_week")).set_index("game_id")
    ratings = ratings.set_index(["season","as_of_week","team"])
    games, teams, gaps = [], [], []
    expected = 0
    with ProcessPoolExecutor(max_workers=2, mp_context=multiprocessing.get_context("spawn")) as pool:
        for year in (2025, 2026):
            retained = pd.read_csv(Path("generated-artifacts/pbp-flow-realism")/str(year)/"games.csv").drop_duplicates("game_id")
            expected += len(retained)
            for week, group in retained.groupby("week"):
                head, _ = strength.fit(d, year, int(week))
                pp, _ = personnel.profiles(ph, year, int(week))
                pack = strength.calibrate_units(json.loads(
                    (training.DIRECTORY/f"kernels_{year}_before_week_{int(week):02d}.json").read_text()))
                for saved in group.itertuples(index=False):
                    game = features.loc[saved.game_id].copy()
                    game["game_id"] = saved.game_id
                    try:
                        rows = av.forecasts(game, ratings, qbs)
                        packs = [av.decorate(pack,head,inputs,pp,year,int(week),game.home_team,game.away_team)
                                 for inputs in av.scenarios(rows,d,game,1102)]
                        jobs = {}
                        for variant in ("before", "after"):
                            jobs[variant] = []
                            for k, base in enumerate(packs):
                                use = copy.deepcopy(base)
                                use["flow_parameters"] = flow
                                if variant == "after":
                                    use["decision_policy_version"] = 2
                                    for team in (game.home_team,game.away_team):
                                        attach_engine(use["teams"][team],b["players"],year,int(week))
                                jobs[variant].append(pool.submit(sample,use,game.home_team,game.away_team,1102+k))
                        for variant, futures in jobs.items():
                            draw = pd.concat([job.result() for job in futures],ignore_index=True)
                            margin, total = draw.home_points-draw.away_points, draw.home_points+draw.away_points
                            games.append(dict(game_id=saved.game_id,season=year,week=int(week),variant=variant,
                                margin=float(margin.mean()),total=float(total.mean()),
                                home_points=float(draw.home_points.mean()),away_points=float(draw.away_points.mean()),
                                actual_margin=saved.actual_margin,actual_total=saved.actual_total,
                                actual_home=saved.actual_home,actual_away=saved.actual_away,
                                **{f"margin_{n}":float(margin.abs().eq(n).mean()) for n in (1,3,4,6,7,8,10,14)}))
                            for side, team in (("home",game.home_team),("away",game.away_team)):
                                teams.append(dict(game_id=saved.game_id,season=year,week=int(week),variant=variant,team=team,
                                    **{c.removeprefix(side+"_"):float(draw[c].mean())
                                       for c in draw if c.startswith(side+"_")}))
                        print(saved.game_id,"complete",flush=True)
                    except Exception as exc:
                        gaps.append(dict(game_id=saved.game_id,error=str(exc)))
                        print(saved.game_id,"ERROR",str(exc),flush=True)
                        if not games:
                            raise RuntimeError("Historical input preparation failed before the first game") from exc
                    pd.DataFrame(games).to_csv(OUT/"games.csv",index=False)
                    pd.DataFrame(teams).to_csv(OUT/"teams.csv",index=False)
                    pd.DataFrame(gaps,columns=["game_id","error"]).to_csv(OUT/"gaps.csv",index=False)
    (OUT/"metadata.json").write_text(json.dumps(dict(
        engine_version=release["engine_version"],parameter_sha256=release["parameter_sha256"],
        sims_per_game=1000,availability_scenarios=4,expected_games=expected,
        completed_games=len(games)//2,failed_games=len(gaps),
        scope="Previously inspected 2025 development and reused 2026 evaluation; not a pristine new holdout",
        tuning=False),indent=2))
    if gaps:
        raise RuntimeError(f"{len(gaps)} historical games failed; see gaps.csv")


if __name__ == "__main__":
    main()
