"""Live projections and human-readable personnel adjustments."""

import numpy as np
import pandas as pd

from src import config
from src.availability import UNITS
from src.availability_effects import load_effects
from src.player_availability import load_player_overrides


def apply_game_availability(predictions, games, effects=None, *, overrides=None):
    effects = effects or load_effects()
    result = predictions.copy()
    lookup = games.set_index("game_id")
    overrides = load_player_overrides() if overrides is None else overrides
    for i, row in result.iterrows():
        game = lookup.loc[row.game_id]
        historical = (int(game.season), int(game.week), game.home_team) in effects.layer._groups
        deltas = effects.game_adjustments(int(game.season), int(game.week), game.home_team,
            game.away_team, historical=historical, overrides=overrides)
        for field in ("margin", "total", "home_score", "away_score"):
            result.loc[i, "baseline_projected_"+field] = row["projected_"+field]
        margin, total = row.projected_margin+deltas["margin"], row.projected_total+deltas["total"]
        h, a = max(0., (total+margin)/2), max(0., (total-margin)/2)
        result.loc[i, ["projected_margin", "projected_total", "projected_home_score", "projected_away_score"]] = [h-a, h+a, h, a]
        for field, delta in deltas.items():
            result.loc[i, "availability_"+field+"_adjustment"] = delta
        result.loc[i, "availability_applied"] = True
        for market, projected in (("spread", "margin"), ("total", "total")):
            column = "spread_line" if market == "spread" else "total_line"
            if column in result:
                result.loc[i, market+"_difference"] = result.loc[i, "projected_"+projected]-row[column]
    return result


def adjust_live_stats(predictions, games, effects=None, *, overrides=None):
    effects = effects or load_effects()
    result = predictions.copy()
    overrides = load_player_overrides() if overrides is None else overrides
    for i, row in result.iterrows():
        opponent = row.away_team if row.side == "home" else row.home_team
        historical = (int(row.season), int(row.week), row.team) in effects.layer._groups
        f = pd.DataFrame([effects.team_features(int(row.season), int(row.week), row.team, opponent,
            historical=historical, overrides=overrides)])
        from src.team_stats import STATS
        for stat in STATS:
            delta = float(effects.model(int(row.season), stat).predict(f)[0])
            result.loc[i, "availability_"+stat+"_adjustment"] = delta
            result.loc[i, "predicted_"+stat] += delta
    return result


def print_availability_report(projections, games):
    effects = load_effects()
    overrides = load_player_overrides()
    lookup = games.set_index("game_id")
    players, unit_rows, adjustment_rows = [], [], []
    for row in projections.itertuples(index=False):
        game = lookup.loc[row.game_id]
        print(f"\n{game.away_team} @ {game.home_team} - availability margin "
              f"{row.availability_margin_adjustment:+.2f}, total {row.availability_total_adjustment:+.2f}")
        for side, other in (("home", "away"), ("away", "home")):
            team, opponent = game[side+"_team"], game[other+"_team"]
            historical = (int(game.season), int(game.week), team) in effects.layer._groups
            p = effects.layer.snapshot(int(game.season), int(game.week), team,
                historical=historical, overrides=overrides)
            indices = effects.layer.indices(int(game.season), int(game.week), team,
                historical=historical, overrides=overrides)
            print(f"\nAVAILABILITY - {team}: {effects.layer.quality_source}")
            for unit in UNITS:
                missing = p.loc[p.unit.eq(unit) & p.is_out]
                names = ", ".join(missing.player_name) or "none"
                print(f"  {unit}: index={indices[unit]:.3f}; out: {names}")
                unit_rows.append(dict(game_id=row.game_id, team=team, unit=unit,
                                      missing_index=indices[unit], players_out=names))
            f = pd.DataFrame([effects.team_features(int(game.season), int(game.week), team, opponent,
                historical=historical, overrides=overrides)])
            deltas = {stat: float(effects.model(int(game.season), stat).predict(f)[0])
                      for stat in ("points", "sacks", "passing_yards", "rushing_yards", "pass_attempts", "rush_attempts")}
            print("  Fitted stat-head adjustments: " + ", ".join(f"{s} {v:+.2f}" for s,v in deltas.items()))
            margin_change = row.projected_margin-row.baseline_projected_margin
            total_change = row.projected_total-row.baseline_projected_total
            score_change = (total_change+(margin_change if side == "home" else -margin_change))/2
            print(f"  Reconciled team score adjustment actually used: {score_change:+.2f} points")
            adjustment_rows.append(dict(game_id=row.game_id, team=team, **deltas))
            p["game_id"] = row.game_id
            players.append(p)
    pd.concat(players, ignore_index=True).to_csv(config.PROCESSED_DIR/"availability_players_current.csv", index=False)
    pd.DataFrame(unit_rows).to_csv(config.PROCESSED_DIR/"availability_units_current.csv", index=False)
    pd.DataFrame(adjustment_rows).to_csv(config.PROCESSED_DIR/"availability_adjustments_current.csv", index=False)
    print("Reconciled score adjustments come from the separately fitted margin/total effects.")
