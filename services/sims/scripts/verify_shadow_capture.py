"""Technical regression benchmark only; never records picks or backfills stages."""
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
import pandas as pd
from src.pbp_sim.phase11b import FROZEN, parameters
from src.pbp_sim.core import simulate


def main():
    params, manifest = parameters()
    file = FROZEN/"inputs/kernels_2026_before_week_09_SF_LV.json"
    pack = json.loads(file.read_text())
    pack["flow_parameters"] = params
    kwargs = dict(sims=10_000, seed=1209, collect_players=True)
    off = simulate(pack, "SF", "LV", **kwargs)
    on = simulate(pack, "SF", "LV", **kwargs, capture_touchdowns=True)
    pd.testing.assert_frame_equal(off["draws"], on["draws"], check_exact=True)
    pd.testing.assert_frame_equal(off["players"], on["players"], check_exact=True)
    for key in off["player_arrays"]:
        np.testing.assert_array_equal(off["player_arrays"][key], on["player_arrays"][key])
    report = dict(context="Technical frozen LV @ SF sample, not a pick or historical backfill",
                  sims=10_000, seed=1209, parameters_sha256=manifest["parameter_sha256"],
                  code_sha256=hashlib.sha256(Path("src/pbp_sim/core.py").read_bytes()).hexdigest(),
                  capture_off_seconds=off["seconds"], capture_on_seconds=on["seconds"],
                  runtime_change_percent=(on["seconds"]/off["seconds"]-1)*100,
                  scores_team_stats_and_existing_player_draws_identical=True,
                  score_draw_sha256=hashlib.sha256(on["draws"].to_csv(index=False).encode()).hexdigest())
    dest = Path("generated-artifacts/shadow-capture-verification.json")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
