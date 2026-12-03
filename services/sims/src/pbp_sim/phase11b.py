"""Private, reproducible typical-game storytelling; no publish/lock operations."""
import copy
import hashlib
import json
import numpy as np
from src.pbp_sim.flow_training import FLOW_OUT
from src.pbp_sim.core import simulate

FROZEN=FLOW_OUT/"frozen"

# User-authorized instrumentation exception, not a new physics freeze.
# The original manifest and parameter hash remain immutable. Any other source
# change still fails closed. Golden-output tests compare against the old core.
TRACE_ONLY_CORE = (
    "d0380233aab2a060e245555ee6619f3595c4b616ba74f03a08ee99a4e9d5c6dc",
    "2fea89a9319d17ca5188e7e056ab56c3416a2c25f220b2fc83b9cb3d6837d720",
)
# User-approved shadow-only TD counters, same model/parameter version. The
# original trace exception remains valid; unrelated source changes fail closed.
SHADOW_CAPTURE_CORE = (
    TRACE_ONLY_CORE[0],
    "a0faf4ead41124e10f6fb4735480063aa5aaafff1550510bc57ffc10e38b1520",
)

def build_snapshot(path,home,away,seed=1102):
    """Use the same pre-week input adapter as validation, without score targets."""
    import pandas as pd
    from src import config
    from src.pbp_sim import actual_validation as av,strength,personnel
    parts=path.stem.split("_");year=int(parts[1]);week=int(parts[-1])
    schedule=pd.read_parquet(config.RAW_DIR/f"schedules_{year}.parquet")
    private=config.PROJECT_ROOT/"generated-artifacts/pbp-private-baseline"
    source=private if (private/"ratings_cache.parquet").exists() else config.PROCESSED_DIR
    ratings=pd.read_parquet(source/"ratings_cache.parquet")
    qbs=pd.read_parquet(source/"qb_ratings_cache.parquet")
    if not ratings.loc[ratings.season.eq(year)&ratings.as_of_week.eq(week)].team.isin([home,away]).sum()==2:
        raise ValueError("Exact pre-week team snapshots unavailable; refusing a current-data fallback.")
    features=av.build_features(schedule,ratings,qbs,qb_mode="pre_week")
    game=features.loc[features.week.eq(week)&features.home_team.eq(home)&features.away_team.eq(away)].iloc[0]
    history=strength.dataset()
    fitted,_=strength.fit(history,year,week)
    profiles,_=personnel.profiles(personnel.history(),year,week)
    rows=av.forecasts(game,ratings.set_index(["season","as_of_week","team"]),qbs)
    inputs=next(av.scenarios(rows,history,game,seed))
    pack=strength.calibrate_units(json.loads(path.read_text()))
    return av.decorate(pack,fitted,inputs,profiles,year,week,home,away)


def prepare_snapshot(path,home,away,seed=1102):
    file=FROZEN/"inputs"/f"{path.stem}_{home}_{away}.json"
    if not file.exists():
        raise ValueError("Private input snapshot not prepared. Run python -m src.pbp_sim.phase11b --prepare offline.")
    return json.loads(file.read_text())


def prepare_latest():
    import pandas as pd
    from src import config
    from src.pbp_sim.training import DIRECTORY
    parameters()  # No input preparation against an unverified engine.
    file=sorted(DIRECTORY.glob("kernels_*_before_week_*.json"))[-1]
    parts=file.stem.split("_");year=int(parts[1]);week=int(parts[-1])
    schedule=pd.read_parquet(config.RAW_DIR/f"schedules_{year}.parquet")
    folder=FROZEN/"inputs";folder.mkdir(exist_ok=True)
    for game in schedule.loc[schedule.week.eq(week)&schedule.game_type.eq("REG")].itertuples():
        dest=folder/f"{file.stem}_{game.home_team}_{game.away_team}.json"
        if dest.exists():continue
        pack=build_snapshot(file,game.home_team,game.away_team)
        dest.write_text(json.dumps(pack,default=lambda x:x.tolist() if isinstance(x,np.ndarray) else x.item()))
        print("Prepared private inputs",game.game_id,flush=True)


def parameters():
    manifest=json.loads((FROZEN/"manifest.json").read_text())
    raw=(FROZEN/"parameters.json").read_bytes()
    if hashlib.sha256(raw).hexdigest()!=manifest["parameter_sha256"]:
        raise ValueError("Frozen parameter checksum mismatch")
    from pathlib import Path
    from src.pbp_sim.release import APPROVED_CORE_SHA256, BASE_PARAMETER_SHA256, engine_version
    for path,digest in manifest["code"].items():
        actual=hashlib.sha256(Path(path).read_bytes()).hexdigest()
        trace_exception=path=="src/pbp_sim/core.py" and (digest,actual) in (TRACE_ONLY_CORE,SHADOW_CAPTURE_CORE)
        release_exception=(path=="src/pbp_sim/core.py" and digest==TRACE_ONLY_CORE[0]
                           and actual==APPROVED_CORE_SHA256
                           and manifest["parameter_sha256"]==BASE_PARAMETER_SHA256)
        if actual!=digest and not trace_exception and not release_exception:
            raise ValueError("Frozen engine code changed; do not silently regenerate")
    return json.loads(raw),dict(manifest, engine_version=engine_version())


def generate(pack,home,away,*,sims=1000,seed=1102):
    frozen,manifest=parameters()
    use=copy.deepcopy(pack);use["flow_parameters"]=frozen
    batch=simulate(use,home,away,sims=sims,seed=seed,collect_players=True)
    draws=batch["draws"]
    features=np.column_stack([draws.home_points-draws.away_points,draws.home_points+draws.away_points])
    scale=np.maximum(np.quantile(features,.75,axis=0)-np.quantile(features,.25,axis=0),1)
    index=int(np.argmin(np.sum(((features-np.median(features,axis=0))/scale)**2,axis=1)))
    trace=simulate(use,home,away,sims=sims,seed=seed,trace_index=index)["play_log"]
    final=draws.iloc[index]
    thread=[f"SIMULATION — not a prediction or actual result. Typical sampled game: {away} {int(final.away_points)}, {home} {int(final.home_points)}."]
    highlights=trace.loc[trace.event.isin(["touchdown","field_goal_made","interception","fumble","safety"])]
    for row in highlights.itertuples():
        seconds=int(row.clock_before if row.quarter==5 else (row.clock_before-1)%900+1)
        thread.append(f"Q{row.quarter} {seconds//60}:{seconds%60:02d} — {row.team}: {row.event.replace('_',' ')}. {away} {row.away_score}, {home} {row.home_score}.")
    thread.append("Illustrative path from the frozen experimental engine. Official picks and props use separate validated models.")
    return dict(home=home,away=away,index=index,seed=seed,sims=sims,thread="\n\n".join(thread),
        play_log=trace,team_stats=final.to_dict(),freeze=manifest["parameter_sha256"])


if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument("--prepare",action="store_true",required=True)
    parser.parse_args();prepare_latest()
