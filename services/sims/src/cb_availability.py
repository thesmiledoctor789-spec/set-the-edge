"""Missing-CB personnel effects, not coverage-scheme features."""

import numpy as np
import pandas as pd

from src.availability_effects import fit_effect
from src.player_usage import ROLE_DEFAULTS

ROLE_MAP = {"WR1": "WR1", "WR2": "WR2", "WR3": "WR3", "WR4+": "WR3", "TE1": "TE", "TE2": "TE"}


class CBEffects:
    def __init__(self, efficiency, layer, team_predictions):
        self.layer, self.cache, self.coefficients = layer, {}, []
        h = efficiency.history.copy()
        h["cb_role"] = h.role.map(ROLE_MAP)
        h = h.loc[h.cb_role.notna()].copy()
        meta = team_predictions[["season", "week", "team", "game_id", "home_team", "away_team",
                                  "own_net_pass", "opp_net_pass"]].drop_duplicates(["season", "week", "team"])
        h = h.merge(meta, on=["season", "week", "team"], how="inner", validate="many_to_one")
        h["defense"] = np.where(h.team.eq(h.home_team), h.away_team, h.home_team)
        table = layer.table()
        h = h.merge(table[["season", "week", "team", "CB", "cb1_out"]].rename(
            columns={"team": "defense", "CB": "missing_CB"}), on=["season", "week", "defense"], how="inner")
        own = table[["season", "week", "team", "WR"]].rename(columns={"WR": "own_missing_WR"})
        h = h.merge(own, on=["season", "week", "team"], how="inner")
        h["ypt_residual"] = h.receiving_yards/h.targets.replace(0, np.nan)-h.expected_ypt
        prior = h.role.map({r: v[0] for r, v in ROLE_DEFAULTS.items()}).fillna(.1)
        reliability = h.pre_games/(h.pre_games+4)
        h["expected_target_share"] = reliability*h.target_share + (1-reliability)*prior
        h["share_residual"] = h.targets/h.team_targets.replace(0, np.nan)-h.expected_target_share
        # Presence is the user-authorized availability proxy. Zero-target
        # active receivers remain in the target-share regression.
        self.history = h.loc[h.snap_share.gt(0)].copy()
        self.columns = ["cb1_out", "missing_CB", "own_missing_WR", "own_net_pass", "opp_net_pass"]

    def model(self, season, role, metric):
        key = season, role, metric
        if key not in self.cache:
            frame = self.history.loc[self.history.cb_role.eq(role)]
            model = fit_effect(frame, metric+"_residual", self.columns, season,
                               weights="targets" if metric == "ypt" else None)
            self.cache[key] = model
            self.coefficients.extend(dict(prediction_season=season, role=role, metric=metric,
                feature=c, effect=float(b), standard_error=float(s),
                training_max_season=model.training_max_season, observations=model.observations,
                units="yards per target" if metric == "ypt" else "target share fraction",
                inference="game-clustered ridge sandwich; observational, not causal")
                for c, b, s in zip(model.columns, model.beta, model.se))
        return self.cache[key]

    def adjust(self, players, opponent, season, week, *, historical, overrides=None):
        result = players.copy()
        indices = self.layer.indices(season, week, opponent, historical=historical, overrides=overrides)
        for column in ("cb_ypt_adjustment", "cb_target_share_adjustment"):
            result[column] = 0.
        for role in ("WR1", "WR2", "WR3", "TE"):
            mask = result.role.map(ROLE_MAP).eq(role) & ~result.is_out
            for metric in ("ypt", "share"):
                model = self.model(season, role, metric)
                delta = model.beta[0]*indices["cb1_out"]+model.beta[1]*indices["CB"]
                if metric == "ypt":
                    result.loc[mask, "yards_per_target"] = (result.loc[mask, "yards_per_target"]+delta).clip(.1, 25)
                    result.loc[mask, "yards_per_reception"] = (result.loc[mask, "yards_per_target"]/result.loc[mask, "catch_rate"]).clip(.5, 35)
                    result.loc[mask, "cb_ypt_adjustment"] = delta
                else:
                    result.loc[mask, "target_share"] = (result.loc[mask, "target_share"]+delta).clip(lower=0)
                    result.loc[mask, "cb_target_share_adjustment"] = delta
        return result
