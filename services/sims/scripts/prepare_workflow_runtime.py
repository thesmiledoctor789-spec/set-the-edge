"""One-time release packaging, not a weekly operating step or model fit."""
from pathlib import Path
import json
import pickle
import shutil


def main():
    from src.workflow_assets import checkpoint, SEED
    from src.workflow_kit import RESOURCES
    from src.pbp_sim.phase11b import FROZEN, parameters
    from src.pbp_sim.story_prepare import load
    parameters()
    RESOURCES.mkdir(parents=True, exist_ok=True)
    package = load()
    package.pop("bundle")
    (RESOURCES/"package.pickle").write_bytes(pickle.dumps(package, protocol=pickle.HIGHEST_PROTOCOL))
    source = sorted((FROZEN/"inputs").glob("kernels_*_before_week_*_*.json"))[-1]
    shutil.copyfile(source, RESOURCES/"kernel.json")
    wp = Path("generated-artifacts/phase11c/replay_wp.pickle")
    shutil.copyfile(wp, RESOURCES/"replay_wp.pickle")
    result = checkpoint(SEED)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
