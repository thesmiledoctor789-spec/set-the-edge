"""Private retained-Final kit recovery; no locks, paid calls, or DB writes."""
import argparse
import copy
import json
import pickle
from pathlib import Path
import numpy as np
from src import simlab
from src.publish_model import load_model_version
from src.workflow_kit import representative, broadcast, prepared_package
from src.pbp_sim.story_thread import draft


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", type=int, required=True)
    parser.add_argument("--diagnose", action="store_true")
    args = parser.parse_args()
    root = Path("generated-artifacts/urgent-tb-chi")
    stage = json.loads((root / f"job-{args.job}.json").read_text())
    saved = stage["result"]["official"]
    folder = root / stage["game_id"]
    folder.mkdir(parents=True, exist_ok=True)
    cache = folder / "bundle.pickle"
    b = pickle.loads(cache.read_bytes()) if cache.exists() else load_model_version(stage["result"]["bundle_id"])
    if not cache.exists():
        cache.write_bytes(pickle.dumps(b))
    if args.diagnose:
        from src.player_usage import retained_usage
        from src.retained_inference import retained_bundle
        with retained_usage(saved):
            rerun = simlab.simulate(retained_bundle(b, saved), stage["game_id"], saved["inputs"], check_kickoff=False)
        (folder / "reproduced.json").write_text(json.dumps(rerun, default=str))
        mismatches = []
        for key, value in saved["summary"].items():
            actual = rerun["summary"].get(key)
            if isinstance(value, (int, float)) and actual is not None:
                if not np.isclose(value, actual, atol=1e-9, rtol=0):
                    mismatches.append(dict(stat=key, saved=value, rerun=actual))
        by_id = {str(p["player_id"]): p for p in rerun["players"]}
        for p in saved["players"]:
            other = by_id.get(str(p["player_id"]), {})
            for key, value in p.items():
                if key.endswith("_median") and isinstance(value, (int, float)) and value is not None:
                    actual = other.get(key)
                    if actual is None or not np.isclose(value, actual, atol=1e-9, rtol=0):
                        mismatches.append(dict(team=p["team"], player=p["player_name"],
                                               stat=key, saved=value, rerun=actual))
        (folder / "compatibility-mismatches.json").write_text(json.dumps(mismatches, indent=2))
        print(json.dumps(mismatches, indent=2), flush=True)
        return
    package_cache = folder / "package.pickle"
    package = pickle.loads(package_cache.read_bytes()) if package_cache.exists() else prepared_package(b)
    if not package_cache.exists():
        package_cache.write_bytes(pickle.dumps(package))
    sink = {}
    story = representative(package, stage["game_id"], saved, batch_sink=sink)
    (folder / "engine-pack.json").write_text(json.dumps(sink["pack"], default=lambda x: x.tolist()))
    story["market"] = dict(consensus_spread=saved["summary"].get("consensus_spread"),
                           consensus_total=saved["summary"].get("consensus_total"))
    (folder / "story.pickle").write_bytes(pickle.dumps(story))
    data = broadcast(story, package)
    (folder / "broadcast.json").write_text(json.dumps(data, allow_nan=False))
    posts = draft(story, manual={}, short=True, market=story["market"])
    (folder / "thread.txt").write_text("\n\n".join(f"{i+1}. {p['text']}" for i,p in enumerate(posts)))
    (folder / "selection.json").write_text(json.dumps(story["selection"], indent=2))
    print("KIT CHECK PASSED", stage["game_id"], "selection", story["selection"]["index"],
          "distance", story["selection"]["distance"], flush=True)


if __name__ == "__main__":
    main()
