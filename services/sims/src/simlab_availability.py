"""Display adapters for the existing, frozen Phase 8 availability layer."""
from __future__ import annotations

import io
import math

import pandas as pd

from src.player_usage import name_key

UNIT_ORDER = ("QB", "RB", "WR", "TE", "OL", "EDGE", "IDL", "LB", "CB", "S")


def availability_roster(bundle, team):
    """Use exactly the live roster/expectations used by Phase 8, not skill allocations."""
    people = bundle["effects"].layer.snapshot(
        bundle["season"], bundle["week"], team, historical=False)
    people["display_unit"] = people.unit.replace({"OT": "OL", "OG": "OL", "C": "OL"})
    people["_order"] = people.display_unit.map(dict(zip(UNIT_ORDER, range(len(UNIT_ORDER)))))
    return people.sort_values(["_order", "expected_snap_share", "player_name"],
                              ascending=[True, False, True]).drop(columns="_order").reset_index(drop=True)


def parsed_overrides(bundle, inputs):
    from src import simlab_store as store
    from src.player_availability import load_player_overrides
    rows = [{**row, "season": bundle["season"], "week": bundle["week"]}
            for row in inputs.get("players", [])]
    raw = pd.DataFrame(rows, columns=store.OVERRIDE_COLUMNS["player"])
    return load_player_overrides(io.StringIO(raw.to_csv(index=False)))


def unit_report(bundle, game, overrides):
    """Report the same missing indices passed into the existing inference functions."""
    rows = []
    for team in (game.away_team, game.home_team):
        indices = bundle["effects"].layer.indices(
            bundle["season"], bundle["week"], team, historical=False, overrides=overrides)
        rows.extend(dict(team=team, unit=unit, missing_index=indices[unit]) for unit in UNIT_ORDER)
    return {"units": rows}


def with_availability(bundle, game, result):
    """Annotate old baselines without re-running or changing their saved forecasts."""
    if "availability" in result:
        return result
    return {**result, "availability": unit_report(bundle, game, parsed_overrides(bundle, result["inputs"]))}


def _number(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def _row(before, current, **labels):
    before, current = _number(before), _number(current)
    return {**labels, "Baseline": before, "Current": current,
            "Change": current-before if before is not None and current is not None else None}


def comparison(result, baseline=None):
    """Display comparisons only: never change fitted effects or round saved values."""
    output = {"units": [], "teams": [], "players": []}
    old_units = {(r["team"], r["unit"]): r["missing_index"]
                 for r in (baseline or {}).get("availability", {}).get("units", [])}
    for row in result.get("availability", {}).get("units", []):
        output["units"].append(_row(old_units.get((row["team"], row["unit"])),
                                   row["missing_index"], Team=row["team"], Unit=row["unit"]))
    summary, before = result["summary"], (baseline or {}).get("summary", {})
    for side in ("away", "home"):
        for stat in ("points", "passing_yards", "rushing_yards", "sacks"):
            key = side+"_projected_score" if stat == "points" else side+"_"+stat+"_mean"
            label = "Sacks Taken" if stat == "sacks" else stat.replace("_", " ").title()
            output["teams"].append(_row(before.get(key), summary.get(key),
                                        Team=summary[side+"_team"], Metric=label))
    if baseline:
        old_players = {(p["team"], name_key(p["player_name"])): p for p in baseline.get("players", [])}
        for player in result.get("players", []):
            old = old_players.get((player["team"], name_key(player["player_name"])), {})
            for key, value in player.items():
                if not key.endswith("_median"):
                    continue
                row = _row(old.get(key), value, Team=player["team"], Player=player["player_name"],
                           Stat=key.removesuffix("_median").replace("_", " ").title())
                if row["Change"] is not None and abs(row["Change"]) > 1e-9:
                    output["players"].append(row)
        output["players"].sort(key=lambda row: abs(row["Change"]), reverse=True)
    return output
