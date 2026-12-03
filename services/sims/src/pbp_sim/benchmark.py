"""Reproducible smoke benchmark, explicitly NOT full-engine acceptance."""
import argparse
from datetime import datetime, timezone
import json

from src.pbp_sim.core import simulate
from src.pbp_sim.training import DIRECTORY


def run(game_id="2026_09_JAX_BAL", sims=5000, seed=1102):
    season, week, away, home = game_id.split("_")
    path = DIRECTORY/f"kernels_{int(season)}_before_week_{int(week):02d}.json"
    pack = json.loads(path.read_text())
    if pack["season"] != int(season) or pack["before_week"] != int(week):
        raise ValueError("Training cutoff does not match benchmark game")
    result = simulate(pack,home,away,sims=sims,seed=seed)
    prefix = DIRECTORY/("prototype_"+game_id)
    result["play_log"].to_csv(str(prefix)+"_play_log.csv",index=False)
    result["draws"].describe(percentiles=[.1,.5,.9]).T.to_csv(str(prefix)+"_summary.csv")
    report = dict(game_id=game_id, simulations=sims, seed=seed,
        generated_at=datetime.now(timezone.utc).isoformat(),
        seconds=result["seconds"], deployment_verified=False, status=result["status"],
        anchored=False, official_pick_created=False, means=result["draws"].mean().to_dict())
    with open(str(prefix)+"_benchmark.json","w") as handle:
        json.dump(report,handle,indent=2)
    return report


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--game",default="2026_09_JAX_BAL")
    parser.add_argument("--sims",type=int,default=5000)
    parser.add_argument("--seed",type=int,default=1102)
    args=parser.parse_args()
    print(json.dumps(run(args.game,args.sims,args.seed),indent=2))
