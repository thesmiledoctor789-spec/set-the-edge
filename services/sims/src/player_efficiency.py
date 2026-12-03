"""Hierarchical efficiency and role-level, opponent-adjusted defensive residuals."""

import numpy as np
import pandas as pd

from src import config

DEFENSE_ROLES = {"WR1": "WR1", "WR2": "WR2", "WR3": "WR3/slot", "WR4+": "WR3/slot",
                 "TE1": "TE", "TE2": "TE", "RB1": "RB", "RB2": "RB", "RB3+": "RB", "RBcommittee": "RB"}
METRICS = {
    "catch_rate": ("receptions", "targets", .65),
    "yards_per_target": ("receiving_yards", "targets", 7.5),
    "yards_per_reception": ("receiving_yards", "receptions", 11.5),
    "yards_per_carry": ("rushing_yards", "carries", 4.3),
    "receiving_td_rate": ("receiving_tds", "targets", .04),
    "rushing_td_rate": ("rushing_tds", "carries", .03),
}


class PlayerEfficiency:
    def __init__(self, data, availability_layer=None, team_predictions=None):
        self.data = data
        self.availability_layer = availability_layer
        self.cb_effects = None
        self.prior_cache = {}
        self.depth_prior_cache = {}
        self.defense_cache = {}
        self.history = data.history.copy()
        for season in sorted(self.history.season.unique()):
            mask = self.history.season.eq(season)
            self.history.loc[mask, "expected_catch"] = self._estimate(self.history.loc[mask], season, "catch_rate", "pre_")
            self.history.loc[mask, "expected_ypt"] = self._estimate(self.history.loc[mask], season, "yards_per_target", "pre_")
            self.history.loc[mask, "expected_ypc"] = self._estimate(self.history.loc[mask], season, "yards_per_carry", "pre_")
        self.history["defense_role"] = self.history.role.map(DEFENSE_ROLES).fillna("OTHER")
        self.history["catch_residual"] = self.history.receptions - self.history.expected_catch * self.history.targets
        self.history["receiving_residual"] = self.history.receiving_yards - self.history.expected_ypt * self.history.targets
        self.history["rush_residual"] = self.history.rushing_yards - self.history.expected_ypc * self.history.carries
        if availability_layer is not None:
            from src.cb_availability import CBEffects
            self.cb_effects = CBEffects(self, availability_layer, team_predictions)

    def adjust_cb(self, players, opponent, season, week, *, historical, overrides=None):
        return self.cb_effects.adjust(players, opponent, season, week, historical=historical, overrides=overrides)

    def priors(self, season):
        if season in self.prior_cache:
            return self.prior_cache[season]
        past = self.data.history.loc[self.data.history.season.lt(season)]
        rows = []
        for role in (*DEFENSE_ROLES, "QB", "OTHER"):
            group = past.loc[past.role.eq(role)]
            row = dict(role=role)
            for name, (numerator, denominator, default) in METRICS.items():
                league = (past[numerator].sum() + 100 * default) / (past[denominator].sum() + 100)
                row[name] = (group[numerator].sum() + 100 * league) / (group[denominator].sum() + 100)
            rows.append(row)
        result = pd.DataFrame(rows).set_index("role")
        self.prior_cache[season] = result
        return result

    def _estimate(self, rows, season, metric, prefix=""):
        numerator, denominator, default = METRICS[metric]
        prior = rows.role.map(self.priors(season)[metric]).fillna(default)
        if "prior_key" in rows:
            if season not in self.depth_prior_cache:
                from src.player_priors import default_prior_keys
                past = self.data.history.loc[self.data.history.season.lt(season)]
                depth = []
                for key, role in default_prior_keys():
                    group = past.loc[past.prior_key.eq(key)]
                    values = dict(prior_key=key)
                    for name, (num, den, baseline) in METRICS.items():
                        center = self.priors(season).loc[role, name] if role in self.priors(season).index else baseline
                        values[name] = (group[num].sum() + 100*center) / (group[den].sum() + 100)
                    depth.append(values)
                self.depth_prior_cache[season] = pd.DataFrame(depth).set_index("prior_key")
            prior = rows.prior_key.map(self.depth_prior_cache[season][metric]).fillna(prior)
        own = rows[prefix + denominator]
        strength = config.PLAYER_EFFICIENCY_PRIOR_ATTEMPTS / np.sqrt(1 + own / config.PLAYER_EFFICIENCY_PRIOR_ATTEMPTS)
        return (rows[prefix + numerator] + strength * prior) / (rows[prefix + denominator] + strength)

    def defense(self, season, week):
        key = (season, week)
        if key in self.defense_cache:
            return self.defense_cache[key]
        # Only these columns participate in this reduction. Copying all 116
        # historical fields twice per game creates a needless transient peak.
        columns = ["tick", "opponent_team", "defense_role", "targets", "carries",
                   "catch_residual", "receiving_residual", "rush_residual"]
        past = self.history.loc[self.history.season.lt(season) |
                                (self.history.season.eq(season) & self.history.week.lt(week)),
                                columns].copy()
        past["_w"] = np.exp2(-(((season - 2017) * 20 + week) - past.tick) / config.PLAYER_HALF_LIFE_WEEKS)
        for col in ("targets", "carries", "catch_residual", "receiving_residual", "rush_residual"):
            past[col] *= past._w
        grouped = past.groupby(["opponent_team", "defense_role"])[
            ["targets", "catch_residual", "receiving_residual"]
        ].sum().reset_index().rename(columns={"opponent_team": "defense"})
        grouped["catch_delta"] = grouped.catch_residual / (grouped.targets + 50.)
        grouped["ypt_delta"] = grouped.receiving_residual / (grouped.targets + 50.)
        priors = self.priors(season).copy()
        priors["defense_role"] = priors.index.map(DEFENSE_ROLES).fillna("OTHER")
        standardized = priors.groupby("defense_role")[["catch_rate", "yards_per_target", "yards_per_carry"]].mean()
        grouped["opponent_adjusted_catch_rate_allowed"] = (
            grouped.defense_role.map(standardized.catch_rate) + grouped.catch_delta).clip(0, 1)
        grouped["opponent_adjusted_yards_per_target_allowed"] = (
            grouped.defense_role.map(standardized.yards_per_target) + grouped.ypt_delta)
        rushing = past.groupby("opponent_team")[["carries", "rush_residual"]].sum()
        rushing["ypc_delta"] = rushing.rush_residual / (rushing.carries + 100.)
        rushing["opponent_adjusted_yards_per_carry_allowed"] = priors.yards_per_carry.mean() + rushing.ypc_delta
        grouped["season"], grouped["week"] = season, week
        self.defense_cache[key] = (grouped, rushing)
        return grouped, rushing

    def adjust(self, players, opponent, season, week):
        result = players.copy()
        for metric in METRICS:
            result[metric] = self._estimate(result, season, metric)
        defense, rushing = self.defense(season, week)
        defense = defense.loc[defense.defense.eq(opponent)].set_index("defense_role")
        roles = result.role.map(DEFENSE_ROLES).fillna("OTHER")
        catch_delta = roles.map(defense.catch_delta).fillna(0)
        ypt_delta = roles.map(defense.ypt_delta).fillna(0)
        result["catch_rate"] = (result.catch_rate + catch_delta).clip(.05, .98)
        result["yards_per_target"] = (result.yards_per_target + ypt_delta).clip(.1, 25)
        result["yards_per_reception"] = (result.yards_per_target / result.catch_rate).clip(.5, 35)
        rush_delta = float(rushing.loc[opponent, "ypc_delta"]) if opponent in rushing.index else 0.
        result["yards_per_carry"] = (result.yards_per_carry + rush_delta).clip(.1, 12.)
        result["defense_catch_delta"], result["defense_ypt_delta"] = catch_delta, ypt_delta
        result["defense_ypc_delta"] = rush_delta
        return result
