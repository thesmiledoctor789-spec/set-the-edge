"""Paired fixed-kernel realism check. No refitting, score targets, or DB writes."""
import copy
import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd

from src.pbp_sim.core import simulate
from src.pbp_sim.phase11b import FROZEN, parameters
from src.qb_rushing_profile import attach_engine, enrich_history


def main():
    out = Path("generated-artifacts/part-b/realism")
    out.mkdir(parents=True, exist_ok=True)
    b, _, _ = pickle.loads(Path("generated-artifacts/typical-sanity/rerun.pickle").read_bytes())
    b["players"].history = enrich_history(b["players"].history)
    flow, manifest = parameters()
    rows, margins = [], []
    for path in sorted((FROZEN/"inputs").glob("*.json")):
        pack = json.loads(path.read_text())
        pack["flow_parameters"] = flow
        home, away = path.stem.split("_")[-2:]
        for variant in ("before", "after"):
            p = copy.deepcopy(pack)
            if variant == "after":
                p["decision_policy_version"] = 2
                for t in p["teams"].values():
                    if "personnel" in t and t["personnel"].get("rusher"):
                        attach_engine(t, b["players"], p["season"], int(path.stem.split("_")[4]))
            result = simulate(p, home, away, sims=1000, seed=1102)
            draw = result["draws"]
            delta = (draw.home_points - draw.away_points).abs()
            for number in (1, 3, 4, 6, 7, 8, 10, 14):
                margins.append(dict(game=path.stem, variant=variant, margin=number,
                                    frequency=float(delta.eq(number).mean())))
            stats = ("fg_attempts", "fourth_attempts", "points", "drives", "punts",
                     "fg_under30_attempts", "fg_30_39_attempts", "fg_40_49_attempts",
                     "fg_50_59_attempts", "fg_60plus_attempts")
            row = dict(game=path.stem, variant=variant)
            for stat in stats:
                row[stat] = float((draw["home_"+stat].mean()+draw["away_"+stat].mean())/2)
            rows.append(row)
            print(path.stem, variant, row, flush=True)
    raw = pd.DataFrame(rows)
    margin = pd.DataFrame(margins)
    raw.to_csv(out/"per_game.csv", index=False)
    raw.groupby("variant").mean(numeric_only=True).to_csv(out/"summary.csv")
    margin.to_csv(out/"per_game_margins.csv", index=False)
    margin.groupby(["variant","margin"]).frequency.mean().unstack(0).to_csv(out/"margins.csv")
    (out/"metadata.json").write_text(json.dumps(dict(
        games=int(raw.game.nunique()), sims_per_game=1000, seed=1102,
        scope="Paired Week 9 frozen-kernel decision/input regression; not a new historical holdout",
        engine_version=manifest["engine_version"], parameter_sha256=manifest["parameter_sha256"],
        refit=False), indent=2))


if __name__ == "__main__":
    main()
