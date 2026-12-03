"""Workspace weather audit and baseline refresh, preserving historical observations."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

from src import simlab as lab, simlab_store as store


def refresh(bundle, output=Path("generated-artifacts/simlab")):
    output.mkdir(parents=True, exist_ok=True)
    existing = store.simulations(bundle["bundle_id"])
    previous_report = output/"week8-weather-and-totals.csv"
    original = (pd.read_csv(previous_report).set_index("game_id").Total_Before.to_dict()
                if previous_report.exists() else {})
    def inputs(game_id):
        return game_id, lab.default_inputs(bundle, game_id)
    ids = list(bundle["fixtures"].game_id)
    with ThreadPoolExecutor(max_workers=6) as pool:
        drafts = dict(pool.map(inputs, ids))
    rows = []
    for gid in ids:
        g, draft = lab.fixture(bundle, gid), drafts[gid]
        w = draft["weather"]
        before = original.get(gid, existing.get(gid, {}).get("results", {}).get("summary", {}).get("projected_total"))
        row = dict(game_id=gid, Stadium=g.stadium, Roof=w["roof_type"], Effective_Roof=w["roof"],
                   Outside_Temperature=w.get("outside_temperature"), Outside_Wind=w.get("outside_wind"),
                   Precipitation_Percent=w.get("precipitation_probability"),
                   Model_Temperature=70. if w["roof"] in ("dome", "closed") else w["temperature"],
                   Model_Wind=0. if w["roof"] in ("dome", "closed") else w["wind"],
                   Forecast_Hour=w.get("forecast_hour"), Weather_Source=w["source"], Total_Before=before)
        if w["source"].startswith("Forecast unavailable") and w["roof"] not in ("dome", "closed"):
            row.update(Error="Outdoor forecast unavailable; not resimulated", Total_After=None)
        else:
            result = lab.simulate(bundle, gid, draft)
            store.save_simulation(gid, bundle["bundle_id"], draft, result, result)
            row["Total_After"] = result["summary"]["projected_total"]
        rows.append(row)
        print(gid, w["roof_type"], w["source"], "total", before, "->", row["Total_After"], flush=True)
        pd.DataFrame(rows).to_csv(output/"week8-weather-and-totals.csv", index=False)
    return pd.DataFrame(rows)


if __name__ == "__main__":
    from src.publish_model import load_model
    refresh(load_model())
