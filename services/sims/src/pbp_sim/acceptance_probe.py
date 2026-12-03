"""Probe bounded anchoring on private Week 9 references; fail closed."""
import json
import pandas as pd
from src import config
from src.pbp_sim.training import DIRECTORY
from src.pbp_sim.anchoring import anchor


def run():
    references = json.loads((config.PROJECT_ROOT/
        "generated-artifacts/pbp-private-baseline/reference_week_9.json").read_text())
    pack = json.loads((DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    all_gaps, runtimes = [], []
    for reference in references["results"]:
        summary = reference["summary"]
        targets = [[summary[side+"_"+stat+"_mean"] if stat != "points" else
                    summary[side+"_projected_score"] for stat in ("passing_yards","rushing_yards","points")]
                   for side in ("home","away")]
        result = anchor(pack,summary["home_team"],summary["away_team"],targets,sims=5000)
        gaps = result["gaps"]
        gaps.insert(0,"game_id",summary["game_id"])
        all_gaps.append(gaps)
        runtimes.append(dict(game_id=summary["game_id"],simulations=5000,
            raw_seconds=result["raw"]["seconds"],total_seconds=result["seconds"],
            converged=result["converged"],iterations=len(result["trace"])-1,
            status=result["status"],multipliers=json.dumps(result["multipliers"]),
            deployment_verified=False,full_engine_accepted=False))
        if summary["game_id"] == "2026_09_JAX_BAL":
            result["candidate"]["play_log"].to_csv(DIRECTORY/"prototype_anchor_JAX_BAL_play_log.csv",index=False)
        # Resumable diagnostic outputs, never pick/model/public writes.
        pd.concat(all_gaps).to_csv(DIRECTORY/"prototype_anchor_gaps_week_9.csv",index=False)
        pd.DataFrame(runtimes).to_csv(DIRECTORY/"prototype_anchor_runtimes_week_9.csv",index=False)
        print(summary["game_id"],result["status"],round(result["seconds"],2),flush=True)
    return pd.DataFrame(runtimes)


if __name__ == "__main__":
    print(run().to_string(index=False))
