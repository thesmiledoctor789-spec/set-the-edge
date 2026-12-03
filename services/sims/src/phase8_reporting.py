"""Identical-QB-cohort reporting; this never fits or changes a forecast."""

import json

import pandas as pd

from src import config
from src.player_validate import metric_tables


def freeze_primary_qbs(rows, reference):
    result = rows.copy()
    keys = ["game_id", "team", "player_id"]
    selected = reference.loc[reference.role.eq("QB") & reference.meaningful_pre_game, keys]
    identities = pd.MultiIndex.from_frame(selected)
    mask = result.role.eq("QB")
    result.loc[mask, "meaningful_pre_game"] = pd.MultiIndex.from_frame(result.loc[mask, keys]).isin(identities)
    return result.loc[result.meaningful_pre_game | result.meaningful_actual_snaps].copy()


def write_tables(metrics):
    out = config.PROCESSED_DIR
    metrics.to_csv(out/"phase8_player_validation.csv", index=False)
    metrics.loc[metrics.role.eq("QB")].to_csv(out/"phase8_qb_before_after.csv", index=False)
    metrics.loc[metrics.role.eq("WR1") & metrics.stat.eq("receiving_yards")
        & metrics.case.ne("phase7_before")].to_csv(out/"phase8_wr1_CB_on_off.csv", index=False)


def finalize_existing():
    artifacts, out = config.PROJECT_ROOT/"generated-artifacts", config.PROCESSED_DIR
    original = pd.read_parquet(artifacts/"player_validation_rows.parquet")
    on = freeze_primary_qbs(pd.read_parquet(artifacts/"phase8_player_rows.parquet"), original)
    existing = pd.read_csv(out/"phase8_player_validation.csv")
    metrics = metric_tables(on)
    metrics["case"] = "phase8_CB_on"
    existing = existing.loc[existing.case.ne("phase8_CB_on")
        & ~(existing.case.eq("phase8_CB_off") & existing.role.eq("QB"))]
    write_tables(pd.concat([existing, metrics], ignore_index=True))
    on.to_parquet(artifacts/"phase8_player_rows.parquet", index=False)
    path = out/"phase8_run.json"
    status = json.loads(path.read_text())
    status["primary_QB_comparison"] = "frozen Phase 7 pre-game QB identities; new mixture-meaningful backups are not added"
    path.write_text(json.dumps(status, indent=2))


if __name__ == "__main__":
    finalize_existing()
