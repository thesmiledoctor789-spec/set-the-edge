"""What the market thought of each team through last week, as a game-model input.

The closing spread and total have predicted results better than this model
(1,736 walk-forward games: the spread tracks the final margin at r = 0.46, the
model at 0.39). The current week's line is what picks are graded against, so it
is never used. Instead each team gets a market rating from the closing lines of
EARLIER weeks only: a spread rating (line = home - away + home field) and a
total rating (line = league + home + away), recent weeks counting most. Those
give a market view of the matchup that knows nothing of this week's news, and
the game model's ridge decides how much to lean on it next to its own ratings.
"""
import numpy as np
import pandas as pd

from src import config

FEATURES = ("market_prior_margin", "market_prior_total")
DECAY = .8          # a line from one week further back counts 80% as much
CARRY_FROM_WEEK = 12  # last season's lines from this week on seed the new season
CARRY_AGE = 6       # and count as if they were this many weeks older than week 1
PENALTY = .5        # ridge pull of each team's rating toward average
HOME_FIELD, LEAGUE_TOTAL = 1.5, 44.  # used only when there are no earlier lines at all


def _ratings(past, column, sign):
    teams = sorted(set(past.home_team) | set(past.away_team))
    index = {team: i for i, team in enumerate(teams)}
    x = np.zeros((len(past), len(teams) + 1))
    x[:, -1] = 1
    rows = np.arange(len(past))
    x[rows, past.home_team.map(index).to_numpy()] = 1
    x[rows, past.away_team.map(index).to_numpy()] += sign
    w = past.weight.to_numpy()
    gram = (x * w[:, None]).T @ x + np.diag([PENALTY] * len(teams) + [0.])
    solved = np.linalg.solve(gram, (x * w[:, None]).T @ past[column].to_numpy(float))
    return dict(zip(teams, solved[:-1])), float(solved[-1])


def _lines(schedules):
    lines = schedules.loc[schedules.game_type.eq("REG") & schedules.spread_line.notna() & schedules.total_line.notna(),
                          ["season", "week", "home_team", "away_team", "spread_line", "total_line"]].copy()
    for side in ("home_team", "away_team"):
        lines[side] = lines[side].replace(config.TEAM_ALIASES)
    return lines


def _reachable(lines, season, week):
    return (lines.season.eq(season) & lines.week.lt(week)) | (lines.season.eq(season - 1) & lines.week.ge(CARRY_FROM_WEEK))


def add_market_prior(games, schedules):
    """Add FEATURES to `games` (one row per game) from closing lines of earlier weeks.

    `schedules` normally holds those earlier weeks. Rows that already carry the features (a bundle's
    fixtures, worked out when it was built) are returned as they are. When only the coming week's
    games are passed, the earlier lines are read from the cached schedule files; if those are not
    on disk either, the rows are flagged `market_prior_available = False` and a model that reads
    the features refuses to predict from them.
    """
    games = games.copy()
    if all(c in games for c in FEATURES) and games.get("market_prior_available", pd.Series(False, games.index)).all():
        return games
    lines = _lines(schedules)
    weeks = list(games[["season", "week"]].drop_duplicates().itertuples(index=False))
    if not any(_reachable(lines, season, week).any() for season, week in weeks):
        try:
            from src.ratings_cache import load_schedules
            lines = _lines(load_schedules(int(games.season.max())))
        except Exception:  # no cached schedule here (a deployment without the data files)
            pass
    games["market_prior_margin"], games["market_prior_total"] = HOME_FIELD, LEAGUE_TOTAL
    games["market_prior_available"] = False
    for (season, week), current in games.groupby(["season", "week"]):
        past = lines.loc[_reachable(lines, season, week)].copy()
        if past.empty:
            continue
        age = np.where(past.season.eq(season), week - past.week, week + CARRY_AGE)
        past["weight"] = DECAY ** age
        spread, home_field = _ratings(past, "spread_line", -1)
        total, league = _ratings(past, "total_line", 1)
        home, away = current.home_team, current.away_team
        neutral = current.location.eq("Neutral").to_numpy() if "location" in current else np.zeros(len(current), bool)
        games.loc[current.index, "market_prior_margin"] = (home.map(spread).fillna(0).to_numpy() - away.map(spread).fillna(0).to_numpy()
                                                            + np.where(neutral, 0., home_field))
        games.loc[current.index, "market_prior_total"] = home.map(total).fillna(0).to_numpy() + away.map(total).fillna(0).to_numpy() + league
        games.loc[current.index, "market_prior_available"] = True
    return games
