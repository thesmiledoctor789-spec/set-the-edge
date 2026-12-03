"""Workspace-only, resumable as-of-week RETRO sims. Never calls an odds API."""
from __future__ import annotations

import argparse
import copy
import json
import time

import pandas as pd

from src import config, simlab as lab, simlab_store as store
from src.features import build_features
from src.weather import defaults, stadium_profile

POLICY = "asof-prior-reports-lastgame-qb-v1"


def retro_bundle(source, season, week, quotes):
    if int(season) != int(source["season"]):
        raise ValueError("Frozen fitted models are season-specific; publish that season's bundle first")
    b = dict(source, season=season, week=week, retro=True, errors=[])
    b["fixtures"] = source["schedules"].loc[
        source["schedules"].season.eq(season) & source["schedules"].week.eq(week)
        & source["schedules"].game_type.eq("REG")].copy()
    # No actual starter IDs, current overrides, observed game-day weather,
    # target-game snaps, or later injury reports enter forecast inputs.
    empty = pd.DataFrame(columns=store.OVERRIDE_COLUMNS["qb"])
    b["qb_defaults"] = build_features(b["fixtures"], b["ratings"], b["qbs"],
        overrides=empty, qb_mode="pre_week")[
            ["game_id", "home_starter_qb_name", "away_starter_qb_name"]].set_index("game_id")
    layer = copy.copy(source["effects"].layer)
    layer.cache, layer._groups = {}, {}
    layer.injuries = layer.injuries.loc[
        layer.injuries.season.lt(season) | (layer.injuries.season.eq(season) & layer.injuries.week.lt(week))].copy()
    layer._rosters = {}
    for key, frame in source["effects"].layer._rosters.items():
        if key[0] != season:
            continue
        frame = frame.loc[frame.week.le(week)].copy()
        prior = frame.loc[frame.week.lt(week)].sort_values("week").drop_duplicates("player_id", keep="last")
        # Target-week roster identity is usable, target-week IR/RES is not
        # proof of a Tuesday announcement. Carry only earlier status evidence.
        mask = frame.week.eq(week)
        frame.loc[mask, "status"] = frame.loc[mask, "player_id"].map(
            prior.set_index("player_id").status).astype("string").fillna("")
        layer._rosters[key] = frame
    b["effects"] = copy.copy(source["effects"])
    b["effects"].layer = layer
    b["retro_quotes"] = quotes
    return b


def line_quotes(source):
    from src.backtest_early import historical_lines
    from src.odds import load_snapshots, read_pulls
    lines = historical_lines(source["schedules"].loc[source["schedules"].season.eq(source["season"])],
        load_snapshots(config.HISTORICAL_SNAPSHOTS_PATH), read_pulls(config.HISTORICAL_PULLS_PATH))
    return lines.loc[lines.snapshot.eq("EARLY")].set_index("game_id")


def backfill(source, weeks=range(1, 8), output_dir=None):
    season = source["season"]
    lines = line_quotes(source)
    existing = {row["run_key"] for row in store.observations(season) if row["tier"] == "Retro"}
    report, started = [], time.perf_counter()
    for week in weeks:
        period = source["schedules"].loc[source["schedules"].season.eq(season)
            & source["schedules"].week.eq(week) & source["schedules"].game_type.eq("REG")]
        quotes = {}
        for game in period.itertuples(index=False):
            line = lines.loc[game.game_id]
            if not line.fair_information or not line.pregame:
                quotes[game.game_id] = None
                continue
            quotes[game.game_id] = dict(
                consensus_spread=line.snapshot_spread if pd.notna(line.snapshot_spread) else game.spread_line,
                consensus_total=line.snapshot_total if pd.notna(line.snapshot_total) else game.total_line,
                odds_pull_timestamp=line.requested_timestamp,
                spread_source="Tuesday historical snapshot" if pd.notna(line.snapshot_spread) else "FALLBACK: nflverse spread_line",
                total_source="Tuesday historical snapshot" if pd.notna(line.snapshot_total) else "FALLBACK: nflverse total_line")
        b = retro_bundle(source, season, week, quotes)
        for game in period.itertuples(index=False):
            key = f"retro:{game.game_id}:{source['model_version']}:{POLICY}"
            if key in existing:
                report.append(dict(game_id=game.game_id, week=week, status="Already saved"))
                continue
            try:
                quote = quotes[game.game_id]
                if quote is None:
                    raise ValueError("Tuesday cutoff does not have complete prior-week information")
                if pd.isna(game.home_score) or pd.isna(game.away_score):
                    raise ValueError("Final score unavailable")
                f = b["qb_defaults"].loc[game.game_id]
                weather = defaults({**stadium_profile(game._asdict(), source["schedules"]), "temp": None, "wind": None})
                weather["source"] = "RETRO neutral weather: no archived pre-cutoff forecast; physical roof default"
                draft = dict(qbs={game.home_team: f.home_starter_qb_name, game.away_team: f.away_starter_qb_name},
                             players=[], weather=weather, manual_spread=None, manual_total=None)
                result = lab.simulate(b, game.game_id, draft, check_kickoff=False)
                cutoff = lines.loc[game.game_id, "requested_timestamp"]
                store.append_simulation(game.game_id, source["bundle_id"], draft, result, tier="Retro",
                    as_of=cutoff, run_key=key, provenance=dict(policy=POLICY, qb_rule="most dropbacks in last game before week",
                        availability="earlier-week reports/reserve status only; no target-game zero-snap proxy",
                        weather=weather["source"], player_projections="Not backfilled; team-level 10,000-draw simulation",
                        quote_timestamp=quote["odds_pull_timestamp"]))
                store.retro_gap(game, None)
                report.append(dict(game_id=game.game_id, week=week, status="Saved", seconds=result["seconds"]))
                print(game.game_id, "RETRO saved", round(result["seconds"], 1), "seconds", flush=True)
            except Exception as exc:
                reason = f"{type(exc).__name__}: {exc}"
                store.retro_gap(game, reason)
                report.append(dict(game_id=game.game_id, week=week, status="Gap", reason=reason))
                print(game.game_id, "GAP", reason, flush=True)
    if output_dir:
        output_dir.mkdir(parents=True, exist_ok=True)
        pd.DataFrame(report).to_csv(output_dir/"retro-backfill.csv", index=False)
    print("Backfill elapsed", round(time.perf_counter()-started, 1), "seconds", flush=True)
    return report


def main():
    from pathlib import Path
    from src.publish_model import load_model
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weeks", default="1,2,3,4,5,6,7")
    args = parser.parse_args()
    backfill(load_model(), [int(w) for w in args.weeks.split(",")], Path("generated-artifacts/simlab"))


if __name__ == "__main__":
    main()
