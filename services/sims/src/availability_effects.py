"""Prior-season, out-of-fold residual augmentation by missing-personnel indices."""

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import pandas as pd

from src import config
from src.availability import MODEL_UNITS, load_availability
from src.team_stats import STATS


@dataclass
class Effect:
    columns: list
    beta: np.ndarray
    se: np.ndarray
    training_max_season: int
    observations: int

    def predict(self, frame):
        # Only the missing-personnel contribution; do not smuggle a global
        # residual intercept into an ostensibly availability-only comparison.
        return frame[self.columns].to_numpy(float) @ self.beta


def fit_effect(frame, target, columns, season, *, weights=None):
    train = frame.loc[frame.season.lt(season) & frame[target].notna()].copy()
    if len(train) < 100:
        return Effect(list(columns), np.zeros(len(columns)), np.full(len(columns), np.nan),
                      int(train.season.max()) if len(train) else season-1, len(train))
    x, y = train[list(columns)].to_numpy(float), train[target].to_numpy(float)
    w = np.ones(len(train)) if weights is None else train[weights].to_numpy(float).clip(.01, 30)
    mu, scale = np.average(x, axis=0, weights=w), np.sqrt(np.average((x-np.average(x, axis=0, weights=w))**2, axis=0, weights=w))
    scale[scale < 1e-8] = 1.
    z = (x-mu)/scale
    yc = y-np.average(y, weights=w)
    bread = np.linalg.inv(z.T@(w[:, None]*z) + config.AVAILABILITY_RIDGE_ALPHA*np.eye(len(columns)))
    beta = bread @ (z.T@(w*yc))
    residual = yc-z@beta
    score = pd.DataFrame(z*(w*residual)[:, None]).groupby(train.game_id.to_numpy()).sum().to_numpy()
    covariance = bread@(score.T@score)@bread
    groups = len(score)
    if groups > 1 and len(train) > len(columns):
        covariance *= groups/(groups-1)*(len(train)-1)/(len(train)-len(columns))
    se = np.sqrt(np.maximum(np.diag(covariance), 0))/scale
    return Effect(list(columns), beta/scale, se, int(train.season.max()), len(train))


class AvailabilityEffects:
    def __init__(self, teams, games, layer):
        self.layer, self.teams, self.games = layer, teams.copy(), games.copy()
        self.indices = layer.table()
        self.cache, self.coefficients = {}, []
        own = self.indices[["season", "week", "team", *MODEL_UNITS, "cb1_out"]]
        self.teams = self.teams.merge(own, on=["season", "week", "team"], how="left", validate="many_to_one")
        for unit in MODEL_UNITS:
            self.teams["own_"+unit] = self.teams[unit].fillna(0)
        self.teams["opponent"] = np.where(self.teams.side.eq("home"), self.teams.away_team, self.teams.home_team)
        opp = own.rename(columns={"team": "opponent", **{u: "opp_"+u for u in (*MODEL_UNITS, "cb1_out")}})
        self.teams = self.teams.merge(opp, on=["season", "week", "opponent"], how="left", validate="many_to_one")
        self.stat_columns = [f"{side}_{u}" for side in ("own", "opp") for u in MODEL_UNITS]
        self.teams[self.stat_columns] = self.teams[self.stat_columns].fillna(0)
        g = []
        for game_id, pair in self.teams.groupby("game_id", sort=False):
            if len(pair) != 2:
                continue
            h, a = pair.loc[pair.side.eq("home")].iloc[0], pair.loc[pair.side.eq("away")].iloc[0]
            row = dict(game_id=game_id, season=int(h.season), week=int(h.week),
                margin_residual=h.points-a.points-(h.projected_points-a.projected_points),
                total_residual=h.points+a.points-(h.projected_points+a.projected_points))
            for u in MODEL_UNITS:
                row["difference_"+u] = h["own_"+u]-a["own_"+u]
                row["sum_"+u] = h["own_"+u]+a["own_"+u]
            g.append(row)
        self.game_rows = pd.DataFrame(g)
        for stat in STATS:
            base = self.teams.projected_points if stat == "points" else self.teams["predicted_"+stat]
            self.teams[stat+"_residual"] = self.teams[stat]-base

    def model(self, season, target):
        key = season, target
        if key not in self.cache:
            if target in ("margin", "total"):
                columns = [(("difference_" if target == "margin" else "sum_")+u) for u in MODEL_UNITS]
                model = fit_effect(self.game_rows, target+"_residual", columns, season)
            else:
                model = fit_effect(self.teams, target+"_residual", self.stat_columns, season)
            if model.training_max_season >= season:
                raise AssertionError("Availability effect used forecast-season outcomes.")
            self.cache[key] = model
            self.coefficients.extend(dict(prediction_season=season, target=target, feature=c,
                effect=float(b), standard_error=float(s), training_max_season=model.training_max_season,
                observations=model.observations, units="target units per +1 missing-unit index",
                inference="game-clustered ridge sandwich; descriptive, not causal")
                for c, b, s in zip(model.columns, model.beta, model.se))
        return self.cache[key]

    def team_features(self, season, week, team, opponent, *, historical, overrides=None):
        own = self.layer.indices(season, week, team, historical=historical, overrides=overrides)
        opp = self.layer.indices(season, week, opponent, historical=historical, overrides=overrides)
        return {**{"own_"+u: own[u] for u in MODEL_UNITS}, **{"opp_"+u: opp[u] for u in MODEL_UNITS}}

    def game_adjustments(self, season, week, home, away, *, historical, overrides=None):
        f = self.team_features(season, week, home, away, historical=historical, overrides=overrides)
        row = {}
        for unit in MODEL_UNITS:
            row["difference_"+unit] = f["own_"+unit]-f["opp_"+unit]
            row["sum_"+unit] = f["own_"+unit]+f["opp_"+unit]
        frame = pd.DataFrame([row])
        return {t: float(self.model(season, t).predict(frame)[0]) for t in ("margin", "total")}

    def apply_components(self, games, teams):
        games, teams = games.copy(), teams.copy()
        for season, selected in teams.groupby("season"):
            model_frame = self.teams.set_index(["game_id", "team"])
            indices = pd.MultiIndex.from_frame(selected[["game_id", "team"]])
            f = model_frame.reindex(indices)[self.stat_columns].fillna(0)
            for position, row in enumerate(selected.itertuples(index=False)):
                opponent = row.away_team if row.side == "home" else row.home_team
                complete_proxy = all((int(row.season), int(row.week), t) in self.layer._groups
                                     for t in (row.team, opponent))
                if pd.notna(row.points) and not complete_proxy:
                    f.iloc[position] = 0.
                    teams.loc[selected.index[position], "availability_unobserved"] = True
                if ((int(row.season), int(row.week), row.team) not in self.layer._groups
                        and pd.isna(row.points)):
                    from src.player_availability import load_player_overrides
                    values = self.team_features(int(row.season), int(row.week), row.team,
                        row.away_team if row.side == "home" else row.home_team,
                        historical=False, overrides=load_player_overrides())
                    f.iloc[position] = pd.Series(values)
            for stat in STATS:
                delta = self.model(int(season), stat).predict(f)
                teams.loc[selected.index, "availability_"+stat+"_adjustment"] = delta
                teams.loc[selected.index, "predicted_"+stat] += delta
        for i, game in games.iterrows():
            season, week = int(game.season), int(game.week)
            historical = all((season, week, t) in self.layer._groups
                             for t in (game.home_team, game.away_team))
            if not historical and pd.notna(game.actual_margin):
                games.loc[i, "availability_unobserved"] = True
                continue
            overrides = None
            if not historical:
                from src.player_availability import load_player_overrides
                overrides = load_player_overrides()
            d = self.game_adjustments(season, week, game.home_team, game.away_team,
                                      historical=historical, overrides=overrides)
            for field in ("margin", "total"):
                games.loc[i, "availability_"+field+"_adjustment"] = d[field]
                games.loc[i, "projected_"+field] += d[field]
            games.loc[i, "projected_home_score"] = max(0., (games.loc[i, "projected_total"]+games.loc[i, "projected_margin"])/2)
            games.loc[i, "projected_away_score"] = max(0., (games.loc[i, "projected_total"]-games.loc[i, "projected_margin"])/2)
            for side in ("home", "away"):
                mask = teams.game_id.eq(game.game_id) & teams.side.eq(side)
                teams.loc[mask, "projected_points"] = games.loc[i, "projected_"+side+"_score"]
                teams.loc[mask, "game_projected_margin"] = games.loc[i, "projected_margin"]
                teams.loc[mask, "game_projected_total"] = games.loc[i, "projected_total"]
        return games, teams


@lru_cache(maxsize=1)
def load_effects():
    from src.ratings_cache import load_schedules, precompute_ratings
    from src.qb_cache import precompute_qb_ratings
    from src.team_stats import build_components
    schedules = load_schedules()
    _, games, teams, _ = build_components(schedules, precompute_ratings(schedules),
        precompute_qb_ratings(schedules), season=config.CURRENT_SEASON, include_availability=False)
    return AvailabilityEffects(teams, games, load_availability())
